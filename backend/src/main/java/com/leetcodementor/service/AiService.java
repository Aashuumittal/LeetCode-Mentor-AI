package com.leetcodementor.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.leetcodementor.dto.request.AiGenerateRequest;
import com.leetcodementor.dto.response.AiGenerateResponse;
import com.leetcodementor.enums.Approach;
import com.leetcodementor.enums.ContentType;
import com.leetcodementor.enums.Language;
import com.leetcodementor.exception.BadRequestException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Flux;

import java.time.Duration;

@Service
@RequiredArgsConstructor
@Slf4j
public class AiService {

    private final GroqService groqService;
    private final GeminiProvider geminiProvider;
    private final RedisTemplate<String, Object> redisTemplate;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public AiGenerateResponse generate(AiGenerateRequest request) {
        String cacheKey = buildCacheKey(
                request.getProblemSlug(),
                request.getLanguage(),
                request.getApproach(),
                request.getContentType()
        );

        // 1. Read only from Redis — the cache is a best-effort optimization, never a hard
        // dependency: a Redis outage must degrade to "always call Groq", not crash the request.
        String cachedResponse = readCacheSafely(cacheKey);
        if (cachedResponse != null) {
            log.info("Redis cache hit for key: {}", cacheKey);
            return AiGenerateResponse.builder()
                    .status("DONE")
                    .content(cachedResponse)
                    .build();
        }

        // 2. Cache miss: Call Groq ONLY (llama-3.3-70b-versatile, blocking request)
        log.info("Redis cache miss for key: {}. Calling Groq...", cacheKey);
        try {
            String content = groqService.blockingGenerate(
                    request.getContentType(),
                    request.getProblemTitle(),
                    request.getProblemSlug(),
                    request.getProblemDescription(),
                    request.getApproach(),
                    request.getLanguage()
            );
            writeCacheSafely(cacheKey, content);
            return AiGenerateResponse.builder()
                    .status("DONE")
                    .content(content)
                    .build();
        } catch (Exception e) {
            log.warn("Groq failed for key: {}. Falling back to Gemini...", cacheKey, e);
            // 3. Fallback: Call Gemini
            try {
                String content = geminiProvider.callBlocking(
                        request.getProblemTitle(),
                        request.getProblemSlug(),
                        request.getProblemDescription(),
                        request.getApproach(),
                        request.getContentType(),
                        request.getLanguage()
                );
                writeCacheSafely(cacheKey, content);
                return AiGenerateResponse.builder()
                        .status("DONE")
                        .content(content)
                        .build();
            } catch (Exception ex) {
                log.error("Gemini fallback also failed for key: {}", cacheKey, ex);
                throw new BadRequestException("Unable to generate answer right now. Please try again.");
            }
        }
    }

    /**
     * Real token streaming for the mentor console (Explain/Hints/Solution/Revision).
     * A Redis hit still streams through this same interface as a single already-complete
     * chunk — the client doesn't need to know whether a response was cached or generated.
     * Wrapped in Flux.defer so that EVERY line here — including the cache read — runs as
     * part of the reactive pipeline: a plain method call would run the cache read eagerly,
     * and any exception there would escape as a raw thrown exception instead of a Flux
     * error, bypassing the onErrorResume fallback below entirely and surfacing as a generic
     * 500 instead of a clean SSE error event.
     */
    public Flux<ServerSentEvent<String>> generateStream(AiGenerateRequest request) {
        return Flux.defer(() -> {
            String cacheKey = buildCacheKey(
                    request.getProblemSlug(),
                    request.getLanguage(),
                    request.getApproach(),
                    request.getContentType()
            );

            String cachedResponse = readCacheSafely(cacheKey);
            if (cachedResponse != null) {
                log.info("Redis cache hit (stream) for key: {}", cacheKey);
                return Flux.just(chunkEvent(cachedResponse), doneEvent());
            }

            log.info("Redis cache miss (stream) for key: {}. Streaming from Groq...", cacheKey);
            StringBuilder accumulated = new StringBuilder();

            return groqService.streamGenerate(
                            request.getContentType(),
                            request.getProblemTitle(),
                            request.getProblemSlug(),
                            request.getProblemDescription(),
                            request.getApproach(),
                            request.getLanguage()
                    )
                    // Side-effect only: pass Groq's already wire-encoded chunks straight through
                    // to the controller untouched, while separately accumulating the decoded
                    // text so the full response can still be Redis-cached once the stream ends.
                    .doOnNext(sse -> {
                        if (sse.event() == null) {
                            accumulated.append(decodeTokenFromWire(sse.data()));
                        }
                    })
                    .doOnComplete(() -> {
                        if (!accumulated.isEmpty()) {
                            writeCacheSafely(cacheKey, accumulated.toString());
                        }
                    })
                    .onErrorResume(e -> {
                        log.warn("Groq streaming failed for key: {}. Falling back to Gemini...", cacheKey, e);
                        try {
                            String content = geminiProvider.callBlocking(
                                    request.getProblemTitle(),
                                    request.getProblemSlug(),
                                    request.getProblemDescription(),
                                    request.getApproach(),
                                    request.getContentType(),
                                    request.getLanguage()
                            );
                            writeCacheSafely(cacheKey, content);
                            return Flux.just(chunkEvent(content), doneEvent());
                        } catch (Exception ex) {
                            log.error("Gemini fallback also failed for key: {}", cacheKey, ex);
                            return Flux.just(errorEvent("Unable to generate answer right now. Please try again."));
                        }
                    });
        }).onErrorResume(e -> {
            // Ultimate safety net: whatever went wrong (cache key building, an unexpected
            // NPE, anything), the client always gets a clean terminal SSE event, never a
            // raw 500 that breaks the stream contract.
            log.error("Unexpected error building AI stream", e);
            return Flux.just(errorEvent("Unable to generate answer right now. Please try again."));
        });
    }

    private String readCacheSafely(String cacheKey) {
        try {
            return (String) redisTemplate.opsForValue().get(cacheKey);
        } catch (Exception e) {
            log.warn("Redis unavailable while reading cache for key: {}. Proceeding without cache.", cacheKey, e);
            return null;
        }
    }

    private void writeCacheSafely(String cacheKey, String content) {
        if (content == null || content.isEmpty()) return;
        try {
            redisTemplate.opsForValue().set(cacheKey, content, Duration.ofDays(30));
        } catch (Exception e) {
            log.warn("Redis unavailable while writing cache for key: {}. Response was still returned.", cacheKey, e);
        }
    }

    private ServerSentEvent<String> chunkEvent(String text) {
        return ServerSentEvent.<String>builder().data(encodeTokenForWire(text)).build();
    }

    private ServerSentEvent<String> doneEvent() {
        return ServerSentEvent.<String>builder().event("done").data(encodeTokenForWire("[DONE]")).build();
    }

    private ServerSentEvent<String> errorEvent(String message) {
        return ServerSentEvent.<String>builder().event("error").data(message).build();
    }

    private String encodeTokenForWire(String token) {
        try {
            return objectMapper.writeValueAsString(token);
        } catch (Exception e) {
            return "\"\"";
        }
    }

    private String decodeTokenFromWire(String wireData) {
        try {
            return objectMapper.readValue(wireData, String.class);
        } catch (Exception e) {
            return "";
        }
    }

    private String buildCacheKey(String slug, Language language, Approach approach, ContentType contentType) {
        return String.format("%s_%s_%s_%s", slug, language.name(), approach.name(), contentType.name()).toLowerCase();
    }
}
