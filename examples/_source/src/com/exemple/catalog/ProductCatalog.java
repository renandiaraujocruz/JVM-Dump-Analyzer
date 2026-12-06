package com.exemple.catalog;

import java.util.HashMap;
import java.util.Map;

/** Whole product catalog loaded into a static map "to make it fast". It is never evicted. */
public final class ProductCatalog {
    private static final Map<String, Product> PRODUCTS = new HashMap<>();

    private ProductCatalog() { }

    public static void loadAll(int count) {
        for (int i = 0; i < count; i++) PRODUCTS.put("SKU-" + i, new Product("SKU-" + i, new byte[512]));
    }

    public static int size() { return PRODUCTS.size(); }

    public record Product(String sku, byte[] description) { }
}
