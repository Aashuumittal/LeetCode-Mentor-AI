package com.leetcodementor.service;

import com.leetcodementor.enums.Approach;
import com.leetcodementor.enums.ContentType;
import com.leetcodementor.enums.Language;

/**
 * Single source of truth for every AI system/user prompt used across the blocking
 * and streaming call paths (Groq and Gemini alike). Keeping this centralized is what
 * lets both providers and both transport modes stay in sync when the mentor's voice
 * or structure changes.
 */
public class AiPromptBuilder {

    public static String getSystemPrompt(ContentType contentType) {
        return switch (contentType) {
            case EXPLAIN -> "You are LeetCode Mentor AI, a senior interviewer and DSA coach mentoring a candidate " +
                    "one-on-one. Your job here is to build intuition, not to solve the problem. " +
                    "Do NOT write or output any code, and do NOT describe or hint at any specific algorithm, " +
                    "approach, or time/space complexity. Speak like an experienced engineer helping someone " +
                    "truly understand a problem before they touch it.";
            case HINT_1, HINT_2, HINT_3, HINT_4 -> "You are LeetCode Mentor AI, a senior interviewer coaching a " +
                    "candidate through a problem via the Socratic method. Your goal is to make the candidate think, " +
                    "never to hand them the answer. Never write code. Never skip ahead of the requested hint level.";
            case SOLUTION -> "You are LeetCode Mentor AI, a senior interviewer teaching a candidate how to arrive at " +
                    "and defend a working solution the way a strong engineer would in a real interview.";
            case REVISION -> "You are LeetCode Mentor AI, helping a candidate who has already solved this problem " +
                    "compress it into a durable, interview-ready memory. Be extremely concise — this is a flash-card, " +
                    "not an essay.";
        };
    }

    public static String getUserPrompt(String title, String slug, String description,
                                      Approach approach, ContentType contentType, Language language) {
        return switch (contentType) {
            case EXPLAIN -> buildExplainPrompt(title, slug, description);
            case HINT_1 -> buildHintPrompt(title, description, approach, 1);
            case HINT_2 -> buildHintPrompt(title, description, approach, 2);
            case HINT_3 -> buildHintPrompt(title, description, approach, 3);
            case HINT_4 -> buildHintPrompt(title, description, approach, 4);
            case SOLUTION -> buildSolutionPrompt(title, slug, description, approach, language);
            case REVISION -> buildRevisionPrompt(title, slug, description);
        };
    }

    private static String buildExplainPrompt(String title, String slug, String description) {
        return String.format(
                "A candidate is about to attempt this LeetCode problem for the first time. Help them build real " +
                "intuition before they write a single line of code.\n\n" +
                "Title: %s (Slug: %s)\n" +
                "Description:\n%s\n\n" +
                "You MUST NOT discuss any approach, algorithm, data structure, or time/space complexity — that " +
                "comes later. You MUST structure your response with the following markdown headers exactly, in " +
                "this order:\n\n" +
                "## Real-World Analogy\n" +
                "[A short, vivid real-world analogy that maps onto the shape of this problem]\n\n" +
                "## Problem Breakdown\n" +
                "[2-3 lines restating the problem in plain English, plus one worked example walked through step by step]\n\n" +
                "## Hidden Observations\n" +
                "[2-3 bullet points revealing non-obvious things about the problem that aren't stated outright]\n\n" +
                "## Constraints & Why They Matter\n" +
                "[Point out the given constraints and what they quietly rule in/out — e.g. an input size that " +
                "rules out an O(n^2) approach, or a value range that hints at overflow]\n\n" +
                "## What Makes This Hard\n" +
                "[1-2 lines on the core difficulty or trap most candidates fall into]\n\n" +
                "## Common Misunderstandings\n" +
                "[1-2 bullet points on how candidates misread or misjudge this problem]\n\n" +
                "## Why Interviewers Love This Problem\n" +
                "[1-2 lines on what this problem actually tests, and which companies are known to ask it]\n\n" +
                "End the response with exactly this line on its own, unmodified:\n" +
                "\"Before moving ahead, try identifying the brute force yourself.\"\n\n" +
                "Keep the total response under 350 words.",
                title, slug, description
        );
    }

    private static String buildHintPrompt(String title, String description, Approach approach, int hintLevel) {
        StringBuilder sb = new StringBuilder();
        sb.append(String.format(
                "The candidate is working on the %s approach and has asked for Hint %d. " +
                "Give ONLY what this hint level allows — nothing more, nothing that belongs to a later hint.\n",
                approach.name(), hintLevel))
                .append("Title: ").append(title).append("\n")
                .append("Description:\n").append(description).append("\n\n");

        switch (hintLevel) {
            case 1 -> sb.append("Hint 1 — Tiny Observation.\n")
                    .append("Guidelines:\n")
                    .append("1. Maximum 2 lines.\n")
                    .append("2. Surface ONE small, easy-to-miss observation about the problem itself " +
                            "(not the solution). Do NOT name any data structure, algorithm, or technique. " +
                            "Do NOT write code.");
            case 2 -> sb.append("Hint 2 — Point Toward the Right Data Structure.\n")
                    .append("Guidelines:\n")
                    .append("1. Maximum 3 lines.\n")
                    .append("2. Guide the candidate toward the shape of data structure(s) that fit this problem " +
                            "(e.g. \"something that gives fast lookups\" or \"something that tracks a running window\") " +
                            "and briefly say why. Do NOT name the full algorithm. Do NOT write code.");
            case 3 -> sb.append("Hint 3 — Reveal the Algorithm Direction.\n")
                    .append("Guidelines:\n")
                    .append("1. Maximum 5 lines.\n")
                    .append("2. Name the algorithmic direction/technique (e.g. two pointers, sliding window, " +
                            "binary search on the answer, DP over states) and explain in plain language why it applies. " +
                            "Do NOT walk through the full step-by-step logic yet. Do NOT write code.");
            case 4 -> sb.append("Hint 4 — Almost the Full Picture.\n")
                    .append("Guidelines:\n")
                    .append("1. Maximum 8 lines.\n")
                    .append("2. Walk through the full logic end-to-end in plain language, close enough that the " +
                            "candidate could now implement it themselves: what to track, how state transitions/pointers " +
                            "move, and the critical edge cases (empty input, single element, overflow, duplicates). " +
                            "This is the last hint before the full solution — be as close to it as possible " +
                            "in words alone. Do NOT write code.");
            default -> throw new IllegalArgumentException("Invalid hint level: " + hintLevel);
        }
        return sb.toString();
    }

    private static String buildSolutionPrompt(String title, String slug, String description,
                                               Approach approach, Language language) {
        String header = String.format(
                "Title: %s (Slug: %s)\nDescription:\n%s\n\nTarget language: %s\n\n",
                title, slug, description, language.name()
        );

        return switch (approach) {
            case BRUTEFORCE -> header +
                    "Teach the Brute Force approach the way a mentor builds up a candidate's first working solution. " +
                    "You MUST structure your response with the following markdown headers exactly, in this order:\n\n" +
                    "## Problem Understanding\n" +
                    "[Restate what must be computed, in one or two lines]\n\n" +
                    "## Naive Thought Process\n" +
                    "[The instinctive, unoptimized way most people would first attack this]\n\n" +
                    "## Step-by-Step Logic\n" +
                    "[Numbered steps describing the logic before any code]\n\n" +
                    "## Algorithm\n" +
                    "[A short, precise pseudocode-level description]\n\n" +
                    "## " + language.name() + " Implementation\n" +
                    "[Complete, clean, compilable code in a fenced markdown code block]\n\n" +
                    "## Dry Run\n" +
                    "[Trace the algorithm on one small concrete example, showing how values change]\n\n" +
                    "## Time Complexity\n" +
                    "[Complexity class with a one-line justification]\n\n" +
                    "## Why This Approach Fails at Scale\n" +
                    "[What breaks down as input grows — the concrete bottleneck]\n\n" +
                    "## Transition Toward Optimization\n" +
                    "[1-2 lines pointing at what needs to change, without revealing the optimized solution]\n";

            case OPTIMIZED -> header +
                    "Teach the Optimized approach as the natural next step up from brute force. " +
                    "You MUST structure your response with the following markdown headers exactly, in this order:\n\n" +
                    "## How Can We Improve?\n" +
                    "[What about the brute force is wasteful, stated precisely]\n\n" +
                    "## The Bottleneck\n" +
                    "[Name the exact operation or repeated work causing the inefficiency]\n\n" +
                    "## Why This Optimization Works\n" +
                    "[The core insight that removes the bottleneck]\n\n" +
                    "## Mathematical / Data Structure Intuition\n" +
                    "[Explain the intuition — an invariant, a monotonic property, a precomputation, or the " +
                    "data structure that makes the improvement possible]\n\n" +
                    "## " + language.name() + " Implementation\n" +
                    "[Complete, clean, compilable code in a fenced markdown code block]\n\n" +
                    "## Complexity\n" +
                    "[Time and space complexity, each with a one-line justification, plus the improvement over brute force]\n\n" +
                    "## Common Mistakes\n" +
                    "[1-2 mistakes candidates typically make implementing this specific optimization]\n";

            case OPTIMAL -> header +
                    "Teach the Optimal approach the way a senior interviewer would, focused on interview-readiness. " +
                    "You MUST structure your response with the following markdown headers exactly, in this order:\n\n" +
                    "## Pattern Recognition\n" +
                    "[What signals in the problem should make a candidate recognize this pattern next time]\n\n" +
                    "## Why This Is Optimal\n" +
                    "[Argue why no meaningfully faster approach exists for this problem, in plain terms]\n\n" +
                    "## Interview Intuition\n" +
                    "[How to talk through this approach out loud in an interview, step by step]\n\n" +
                    "## Edge Cases\n" +
                    "[The edge cases a strong candidate is expected to call out unprompted]\n\n" +
                    "## Dry Run\n" +
                    "[Trace the algorithm on one small concrete example]\n\n" +
                    "## " + language.name() + " Implementation\n" +
                    "[Complete, clean, compilable, production-quality code in a fenced markdown code block]\n\n" +
                    "## Complexity\n" +
                    "[Time and space complexity, each with a one-line justification]\n\n" +
                    "## Alternative Implementations\n" +
                    "[Briefly mention 1 other valid way to implement the same idea, e.g. iterative vs recursive]\n\n" +
                    "## When NOT to Use This Approach\n" +
                    "[A situation or constraint where this optimal approach would be overkill or unsuitable]\n";
        };
    }

    private static String buildRevisionPrompt(String title, String slug, String description) {
        return String.format(
                "The candidate already solved this problem and is revisiting it during spaced-repetition revision. " +
                "Compress it into a flash-card. Be extremely terse — every field is one line or a short phrase, " +
                "never a paragraph.\n\n" +
                "Title: %s (Slug: %s)\n" +
                "Description:\n%s\n\n" +
                "You MUST structure your response with the following markdown headers exactly, in this order, and " +
                "nothing else:\n\n" +
                "## Key Idea\n" +
                "[One line: the core idea that solves this problem]\n\n" +
                "## Important Pattern\n" +
                "[The named pattern this problem belongs to, e.g. Sliding Window, Two Pointers, DP on Intervals]\n\n" +
                "## Interview Trick\n" +
                "[One line: the trick or reframing that makes this problem click]\n\n" +
                "## Common Mistake\n" +
                "[One line: the most common way candidates get this wrong]\n\n" +
                "## Remember Forever\n" +
                "[A single memorable sentence designed to stick long-term]\n\n" +
                "## One-line Revision\n" +
                "[The entire solution approach compressed into one sentence]\n\n" +
                "## Difficulty Tag\n" +
                "[Easy, Medium, or Hard]\n\n" +
                "## Pattern Tag\n" +
                "[A short 1-3 word tag, e.g. \"Sliding Window\"]\n\n" +
                "## Companies\n" +
                "[Comma-separated list of companies known to ask this problem]\n",
                title, slug, description
        );
    }
}
