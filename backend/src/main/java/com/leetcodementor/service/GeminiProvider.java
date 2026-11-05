package com.leetcodementor.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.leetcodementor.enums.Approach;
import com.leetcodementor.enums.ContentType;
import com.leetcodementor.enums.Language;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.reactive.function.client.WebClient;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
@Slf4j
public class GeminiProvider implements AiProvider {

    private final WebClient geminiWebClient;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Value("${gemini.api.key:}")
    private String apiKey;

    @Value("${gemini.api.model:gemini-2.5-flash}")
    private String modelName;

    @Override
    public String getProviderName() {
        return "Gemini";
    }

    @Override
    public String getModelName() {
        return modelName;
    }

    @Override
    public String callBlocking(String title, String slug, String description,
                               Approach approach, ContentType contentType, Language language) {
        log.info("Calling Gemini Model ({}) for slug: {}...", modelName, slug);

        String systemPrompt = AiPromptBuilder.getSystemPrompt(contentType);
        String userPrompt = AiPromptBuilder.getUserPrompt(title, slug, description, approach, contentType, language);

        return blockChatCompletion(systemPrompt, userPrompt);
    }

    public String codeReview(String code, Language language, String problemSlug) {
        log.info("Calling Gemini Model ({}) for code review...", modelName);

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

    public String blockChatCompletion(String systemPrompt, String userPrompt) {
        if (apiKey == null || apiKey.isBlank()) {
            log.warn("Gemini API key is not configured. Fallback cannot proceed.");
            throw new IllegalStateException("Gemini API key is not configured");
        }

        Map<String, Object> requestBody = Map.of(
                "contents", List.of(
                        Map.of("parts", List.of(Map.of("text", userPrompt)))
                ),
                "systemInstruction", Map.of(
                        "parts", List.of(Map.of("text", systemPrompt))
                )
        );

        String uri = String.format("/v1beta/models/%s:generateContent?key=%s", modelName, apiKey);

        try {
            String response = geminiWebClient.post()
                    .uri(uri)
                    .bodyValue(requestBody)
                    .retrieve()
                    .bodyToMono(String.class)
                    .timeout(Duration.ofSeconds(30))
                    .block();

            JsonNode root = objectMapper.readTree(response);
            String content = root.path("candidates")
                    .path(0)
                    .path("content")
                    .path("parts")
                    .path(0)
                    .path("text")
                    .asText();

            if (content == null || content.isBlank()) {
                throw new RuntimeException("Gemini returned an empty response.");
            }

            return content;
        } catch (Exception e) {
            log.error("Error calling Gemini API: {}", e.getMessage());
            throw new RuntimeException("Gemini API error: " + e.getMessage(), e);
        }
    }
}
