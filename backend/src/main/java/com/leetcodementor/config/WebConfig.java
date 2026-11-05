package com.leetcodementor.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Web MVC configuration.
 * Note: CORS configuration is centrally managed via SecurityConfig's CorsConfigurationSource
 * to maintain a single source of truth and avoid conflicting filter/MVC mappings.
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {
}
