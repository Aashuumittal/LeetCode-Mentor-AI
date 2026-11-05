package com.leetcodementor.config;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CorsConfigTest {

    private MockMvc mockMvc;

    @RestController
    static class DummyController {
        @GetMapping("/api/test")
        public ResponseEntity<String> testGet() {
            return ResponseEntity.ok("ok");
        }

        @PostMapping("/api/auth/login")
        public ResponseEntity<String> login() {
            return ResponseEntity.ok("logged in");
        }
    }

    @BeforeEach
    void setUp() {
        SecurityConfig securityConfig = new SecurityConfig(null, null, null);
        ReflectionTestUtils.setField(securityConfig, "allowedOrigins", "chrome-extension://*");
        CorsConfigurationSource source = securityConfig.corsConfigurationSource();

        mockMvc = MockMvcBuilders.standaloneSetup(new DummyController())
                .addFilters(new CorsFilter(source))
                .build();
    }

    @Test
    void whenOriginIsChromeExtension_thenAllowed() throws Exception {
        mockMvc.perform(options("/api/auth/login")
                        .header("Origin", "chrome-extension://abcdef")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "chrome-extension://abcdef"))
                .andExpect(header().string("Access-Control-Allow-Credentials", "true"));
    }

    @Test
    void whenOriginIsEvilDomain_thenRejected() throws Exception {
        mockMvc.perform(options("/api/auth/login")
                        .header("Origin", "https://evil.example")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test
    void whenGetWithChromeExtensionOrigin_thenAllowed() throws Exception {
        mockMvc.perform(get("/api/test")
                        .header("Origin", "chrome-extension://abcdef"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "chrome-extension://abcdef"));
    }

    @Test
    void whenGetWithEvilDomainOrigin_thenRejected() throws Exception {
        mockMvc.perform(get("/api/test")
                        .header("Origin", "https://evil.example"))
                .andExpect(status().isForbidden());
    }
}
