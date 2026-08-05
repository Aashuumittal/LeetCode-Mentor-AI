package com.leetcodementor.controller;

import com.leetcodementor.dto.request.AiGenerateRequest;
import com.leetcodementor.dto.response.AiGenerateResponse;
import com.leetcodementor.dto.response.ApiResponse;
import com.leetcodementor.service.AiService;
import com.leetcodementor.service.GeminiService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.codec.ServerSentEvent;
import org.springframework.web.bind.annotation.*;
import reactor.core.publisher.Flux;

@RestController
@RequestMapping("/api/ai")
@RequiredArgsConstructor
public class AiController {

    private final AiService aiService;
    private final GeminiService geminiService;

    @PostMapping("/generate")
    public ResponseEntity<ApiResponse<AiGenerateResponse>> generate(@Valid @RequestBody AiGenerateRequest request) {
        AiGenerateResponse response = aiService.generate(request);
        return ResponseEntity.ok(ApiResponse.success(response, "AI suggestion retrieved successfully"));
    }

    @PostMapping(value = "/generate/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public Flux<ServerSentEvent<String>> generateStream(@Valid @RequestBody AiGenerateRequest request) {
        return aiService.generateStream(request);
    }

    @PostMapping("/gemini/generate")
    public ResponseEntity<ApiResponse<AiGenerateResponse>> generateGemini(@Valid @RequestBody AiGenerateRequest request) {
        AiGenerateResponse response = geminiService.generate(request);
        return ResponseEntity.ok(ApiResponse.success(response, "AI suggestion retrieved successfully via Gemini 2.5"));
    }
}
