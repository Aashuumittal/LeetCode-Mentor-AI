package com.leetcodementor.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.leetcodementor.enums.Approach;
import com.leetcodementor.enums.ContentType;
import com.leetcodementor.enums.Language;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.stereotype.Service;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;
import reactor.util.retry.Retry;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class GroqService {

    private final WebClient groqWebClient;
    private final ObjectMapper objectMapper = new ObjectMapper();
    @org.springframework.beans.factory.annotation.Value("${ai.model1:openai/gpt-oss-120b}")
    private String modelName;

    /**
     * Blocking mentor-content generation (Explain/Hints/Solution/Revision). Prompts always
     * come from AiPromptBuilder — the single source of truth shared with the streaming path
     * and with the Gemini fallback provider.
     */
    public String blockingGenerate(ContentType contentType, String title, String slug, String description,
                                    Approach approach, Language language) {
        String systemPrompt = AiPromptBuilder.getSystemPrompt(contentType);
        String userPrompt = AiPromptBuilder.getUserPrompt(title, slug, description, approach, contentType, language);
        return blockChatCompletion(systemPrompt, userPrompt);
    }

    /**
     * Streaming counterpart of {@link #blockingGenerate}, used by the real token-streaming
     * endpoint. Same prompts, same content types, just emitted incrementally over SSE.
     */
    public Flux<ServerSentEvent<String>> streamGenerate(ContentType contentType, String title, String slug, String description,
                                                        Approach approach, Language language) {
        String systemPrompt = AiPromptBuilder.getSystemPrompt(contentType);
        String userPrompt = AiPromptBuilder.getUserPrompt(title, slug, description, approach, contentType, language);
        return streamChatCompletion(systemPrompt, userPrompt);
    }

    /**
     * Ask Groq to estimate which of our 7 known companies frequently ask this
     * problem. Returns a raw JSON string (array of {company, frequency} objects)
     * that the caller must parse. Uses blockChatCompletion — fast, no streaming.
     */
    public String getCompanyFrequencies(String title, String slug, String description) {
        log.info("Requesting AI company frequencies for problem: {}", title);

        String systemPrompt = "You are a LeetCode interview data analyst. " +
                "You have deep knowledge of which companies ask which LeetCode problems based on publicly available interview reports. " +
                "Return ONLY a valid JSON array. No markdown, no explanation, no preamble.";

        String userPrompt = String.format(
                "For the LeetCode problem \"%s\" (slug: %s), estimate how frequently each of the following companies asks it in interviews.\n\n" +
                "Problem description (for context):\n%s\n\n" +
                "Companies to evaluate: GOOGLE, AMAZON, MICROSOFT, ADOBE, UBER, ATLASSIAN, FLIPKART\n\n" +
                "Return ONLY a JSON array for companies that ask this problem (frequency > 0). Omit companies that don't ask it.\n" +
                "Each element must have exactly these two fields:\n" +
                "  - \"company\": one of the company names above (ALL CAPS)\n" +
                "  - \"frequency\": an integer between 1 and 50 representing how many times it has been reported\n\n" +
                "Example output format (do not copy these numbers, give real estimates):\n" +
                "[{\"company\":\"GOOGLE\",\"frequency\":22},{\"company\":\"AMAZON\",\"frequency\":15}]\n\n" +
                "Return ONLY the JSON array. Nothing else.",
                title, slug, description != null ? description : "Not provided"
        );

        return blockChatCompletion(systemPrompt, userPrompt);
    }

    public String codeReview(String code, Language language, String problemSlug) {
        log.info("Sending codeReview request to Groq API...");

        String systemPrompt = "You are a senior software engineer reviewing a pull request from a candidate " +
                "preparing for coding interviews. Be specific and reference the actual submitted code in every " +
                "field — never give generic praise or generic advice. Return ONLY a valid, parseable JSON object " +
                "matching the requested schema.";

        String userPrompt = "Code details:\n" +
                "- Programming Language: " + language.name() + "\n" +
                "- Optional Problem Context (slug): " + (problemSlug != null ? problemSlug : "Not provided") + "\n\n" +
                "Code Snippet:\n" +
                "-----------------------------------------\n" +
                code + "\n" +
                "-----------------------------------------\n\n" +
                "You MUST respond ONLY with a JSON object. Do not include markdown code block characters like ```json or any other conversational text. " +
                "Ensure fields have correct types. If no issues are found in a list-type field, return an empty array. " +
                "Every string field must reference something concrete from the submitted code (a variable name, a line, a specific construct) " +
                "— do not write generic statements that could apply to any code. If the solution is already optimal, say so explicitly in " +
                "finalVerdict and explain WHY, instead of inventing improvements.\n\n" +
                "JSON Schema:\n" +
                "{\n" +
                "  \"syntaxIssues\": [\n" +
                "    { \"line\": 12, \"issue\": \"Brief description\", \"fix\": \"How to fix it\" }\n" +
                "  ],\n" +
                "  \"logicIssues\": [\n" +
                "    { \"description\": \"Logic bug details\", \"suggestion\": \"What to change\" }\n" +
                "  ],\n" +
                "  \"optimizations\": [\n" +
                "    { \"description\": \"Optimization details\", \"improvedCode\": \"Optimized code block\" }\n" +
                "  ],\n" +
                "  \"betterApproach\": {\n" +
                "    \"description\": \"Alternative approach details (e.g. O(N) instead of O(N^2))\",\n" +
                "    \"example\": \"Code illustration or logic flow description\"\n" +
                "  },\n" +
                "  \"timeComplexity\": {\n" +
                "    \"current\": \"e.g., O(N^2)\",\n" +
                "    \"optimized\": \"e.g., O(N)\",\n" +
                "    \"explanation\": \"Brief complexity analysis referencing the actual loops/calls in the code\"\n" +
                "  },\n" +
                "  \"spaceComplexity\": {\n" +
                "    \"current\": \"e.g., O(1)\",\n" +
                "    \"optimized\": \"e.g., O(N)\",\n" +
                "    \"explanation\": \"Brief memory usage analysis referencing the actual data structures used\"\n" +
                "  },\n" +
                "  \"correctness\": \"Does the code correctly solve the stated problem? Reference specific lines/logic.\",\n" +
                "  \"edgeCasesMissed\": [\"Specific edge case the submitted code does not handle, e.g. empty input, single element, duplicates, overflow\"],\n" +
                "  \"readability\": \"Comment on readability, referencing specific lines or constructs\",\n" +
                "  \"variableNaming\": \"Comment on specific variable names in the code — call out any that are unclear\",\n" +
                "  \"modularity\": \"Comment on whether the code should be broken into helper functions/methods, referencing the actual structure\",\n" +
                "  \"potentialBugs\": [\"A specific potential bug referencing a line or variable in the submitted code\"],\n" +
                "  \"interviewFeedback\": \"How this submission would land in a real interview — communication, structure, correctness under pressure\",\n" +
                "  \"score\": 7,\n" +
                "  \"suggestedImprovements\": [\"A specific, actionable improvement referencing the submitted code\"],\n" +
                "  \"alternativeSolution\": \"A better alternative approach in prose, or null if the current solution is already optimal\",\n" +
                "  \"bestPractices\": [\"A specific best-practice callout referencing the submitted code\"],\n" +
                "  \"finalVerdict\": \"One paragraph final verdict. If already optimal, explicitly explain why instead of inventing critique.\"\n" +
                "}";

        return blockChatCompletion(systemPrompt, userPrompt);
    }

    private Flux<ServerSentEvent<String>> streamChatCompletion(String systemPrompt, String userPrompt) {
        Map<String, Object> requestBody = Map.of(
                "model", modelName,
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", userPrompt)
                ),
                "stream", true
        );

        ParameterizedTypeReference<ServerSentEvent<String>> typeRef = new ParameterizedTypeReference<>() {};

        return groqWebClient.post()
                .uri("")
                .bodyValue(requestBody)
                .retrieve()
                .bodyToFlux(typeRef)
                .timeout(Duration.ofSeconds(30))
                .retryWhen(Retry.backoff(2, Duration.ofSeconds(2))
                        .maxBackoff(Duration.ofSeconds(15))
                        .filter(GroqService::isRetryable)
                )
                .map(sse -> parseGroqChunk(sse.data()))
                .filter(text -> !text.isEmpty())
                .map(text -> ServerSentEvent.<String>builder()
                        .data(encodeTokenForWire(text))
                        .build())
                .concatWith(Flux.just(ServerSentEvent.<String>builder().event("done").data(encodeTokenForWire("[DONE]")).build()))
                .doOnCancel(() -> log.info("Groq streaming request was cancelled by client."));
                // Deliberately no onErrorResume here: errors must propagate as a real Reactor
                // error signal so the caller (AiService) can fall back to Gemini. Swallowing
                // them into a fake "event:error" SSE would make that fallback unreachable.
    }

    private String blockChatCompletion(String systemPrompt, String userPrompt) {
        Map<String, Object> requestBody = Map.of(
                "model", modelName,
                "messages", List.of(
                        Map.of("role", "system", "content", systemPrompt),
                        Map.of("role", "user", "content", userPrompt)
                ),
                "stream", false
        );

        try {
            String response = groqWebClient.post()
                    .uri("")
                    .bodyValue(requestBody)
                    .retrieve()
                    .bodyToMono(String.class)
                    .timeout(Duration.ofSeconds(30))
                    .retryWhen(Retry.backoff(3, Duration.ofSeconds(3))
                            .maxBackoff(Duration.ofSeconds(20))
                            .filter(GroqService::isRetryable)
                    )
                    .block();

            JsonNode root = objectMapper.readTree(response);
            return root.path("choices")
                    .path(0)
                    .path("message")
                    .path("content")
                    .asText();
        } catch (Exception e) {
            log.error("Error calling Groq API (blocking)", e);
            throw new RuntimeException("Groq API error: " + e.getMessage(), e);
        }
    }

    /**
     * SSE "data:" field values are whitespace-fragile: a token that IS a single
     * space, or that starts/ends with one, can get trimmed by intermediate
     * writers/proxies or by a naive client-side parser. JSON-encoding the token
     * guarantees every character (including spaces) survives transport intact.
     * The frontend must JSON.parse() each data line to recover the exact text.
     */
    private String encodeTokenForWire(String token) {
        try {
            return objectMapper.writeValueAsString(token);
        } catch (Exception e) {
            // Fallback: should never happen for a plain String, but never drop data.
            return "\"\"";
        }
    }

    private String parseGroqChunk(String chunk) {
        if (chunk == null || chunk.trim().isEmpty() || "[DONE]".equals(chunk.trim())) {
            return "";
        }
        try {
            JsonNode root = objectMapper.readTree(chunk);
            JsonNode choices = root.path("choices");
            if (choices.isArray() && choices.size() > 0) {
                JsonNode delta = choices.get(0).path("delta");
                if (delta.has("content")) {
                    return delta.path("content").asText();
                }
            }
        } catch (Exception e) {
            log.debug("Skip non-JSON chunk: {}", chunk);
        }
        return "";
    }

    /**
     * Retries on transient network failures (IOException/TimeoutException) and
     * on HTTP 429 (Groq rate limit) — the original filter only covered the
     * former, so every 429 used to fail the call immediately with zero
     * in-place retry, relying entirely on the caller's own outer retry loop.
     */
    private static boolean isRetryable(Throwable t) {
        if (t instanceof java.io.IOException || t instanceof java.util.concurrent.TimeoutException) {
            return true;
        }
        if (t instanceof org.springframework.web.reactive.function.client.WebClientResponseException wcre) {
            return wcre.getStatusCode().value() == 429;
        }
        return false;
    }
}
