package com.exemple.catalog;

import com.exemple.order.OrderService;
import java.util.HashMap;
import java.util.Map;

/** Refreshes prices while holding the cache monitor, so every request that reads a price waits behind the refresh. */
public class PriceCache {
    private final Map<String, Long> prices = new HashMap<>();

    public synchronized long priceOf(String sku) {
        if (prices.isEmpty()) refreshFromRemote();
        return prices.getOrDefault(sku, 0L);
    }

    public synchronized void refreshFromRemote() {
        prices.putAll(PricingClient.fetchAllPrices());
    }

    /** Stands in for a slow HTTP call to the pricing service. */
    public static class PricingClient {
        public static Map<String, Long> fetchAllPrices() {
            OrderService.pause(600_000);
            return Map.of("SKU-1", 1999L);
        }
    }
}
