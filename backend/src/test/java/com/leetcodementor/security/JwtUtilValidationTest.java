package com.leetcodementor.security;

import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class JwtUtilValidationTest {

    @Test
    void whenSecretIsMissing_thenThrowsIllegalStateException() {
        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret", null);

        IllegalStateException ex = assertThrows(IllegalStateException.class, jwtUtil::validateSecret);
        assertTrue(ex.getMessage().contains("missing or empty"), "Expected missing/empty message, got: " + ex.getMessage());
    }

    @Test
    void whenSecretIsBlank_thenThrowsIllegalStateException() {
        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret", "   ");

        IllegalStateException ex = assertThrows(IllegalStateException.class, jwtUtil::validateSecret);
        assertTrue(ex.getMessage().contains("missing or empty"), "Expected missing/empty message, got: " + ex.getMessage());
    }

    @Test
    void whenSecretIsNotValidBase64_thenThrowsIllegalStateException() {
        JwtUtil jwtUtil = new JwtUtil();
        ReflectionTestUtils.setField(jwtUtil, "secret", "ThisIsNotValidBase64!@#$%^&*()");

        IllegalStateException ex = assertThrows(IllegalStateException.class, jwtUtil::validateSecret);
        assertTrue(ex.getMessage().contains("not valid Base64"), "Expected not valid Base64 message, got: " + ex.getMessage());
    }

    @Test
    void whenSecretDecodesToFewerThan32Bytes_thenThrowsIllegalStateException() {
        JwtUtil jwtUtil = new JwtUtil();
        // Base64 encoding of "short-secret" (12 bytes)
        ReflectionTestUtils.setField(jwtUtil, "secret", "c2hvcnQtc2VjcmV0");

        IllegalStateException ex = assertThrows(IllegalStateException.class, jwtUtil::validateSecret);
        assertTrue(ex.getMessage().contains("at least 32 bytes"), "Expected at least 32 bytes message, got: " + ex.getMessage());
    }

    @Test
    void whenSecretIsValidBase64Of32BytesOrMore_thenSucceeds() {
        JwtUtil jwtUtil = new JwtUtil();
        // 48-byte random Base64
        ReflectionTestUtils.setField(jwtUtil, "secret", "dGhpcy1pcy1hLXZlcnktc2VjdXJlLWFuZC1sb25nLWp3dC1zZWNyZXQta2V5LXRoYXQtaXMtdXNlZC1mb3ItbGVldGNvZGUtbWVudG9yLWFp");

        jwtUtil.validateSecret(); // Should not throw
    }
}
