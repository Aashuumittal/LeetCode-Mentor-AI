package com.leetcodementor.ratelimit;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.lang.reflect.Field;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class RateLimitFilterTest {

    @Test
    void testFilterAllowsRequestsUnderLimit() throws Exception {
        RateLimitFilter filter = new RateLimitFilter();
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("192.168.1.1");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain filterChain = new MockFilterChain();

        filter.doFilter(request, response, filterChain);

        assertEquals(200, response.getStatus());
        assertEquals(1, filter.getLimiterCount());
    }

    @Test
    void testEvictIdleBucketsRemovesOldEntries() throws Exception {
        RateLimitFilter filter = new RateLimitFilter();
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.0.0.1");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain filterChain = new MockFilterChain();

        filter.doFilter(request, response, filterChain);
        assertEquals(1, filter.getLimiterCount());

        Field limitersField = RateLimitFilter.class.getDeclaredField("limiters");
        limitersField.setAccessible(true);
        @SuppressWarnings("unchecked")
        Map<String, RateLimitFilter.TokenBucket> map = (Map<String, RateLimitFilter.TokenBucket>) limitersField.get(filter);

        RateLimitFilter.TokenBucket tb = map.get("10.0.0.1");
        tb.setLastAccessTime(System.currentTimeMillis() - 15 * 60 * 1000L);

        // Run eviction
        filter.evictIdleBuckets();

        // Bucket should be evicted
        assertEquals(0, filter.getLimiterCount());
    }
}
