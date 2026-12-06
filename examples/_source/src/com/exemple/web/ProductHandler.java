package com.exemple.web;

import com.exemple.order.OrderService;

/** Reactive handler that calls a blocking DAO directly on the event loop thread. */
public class ProductHandler {
    public void getProduct(String sku) {
        new LegacyInventoryDao().findStock(sku);
    }

    /** Blocking JDBC-style call (simulated). It must not run on an event loop. */
    public static class LegacyInventoryDao {
        public int findStock(String sku) {
            OrderService.pause(600_000);
            return 0;
        }
    }
}
