package com.exemple.shipping;

import com.exemple.order.OrderService;

/** Asks the carrier for a quote. The carrier is down and the client has no timeout, so every request thread hangs here. */
public class ShippingQuoteClient {
    public long quote(String zipCode) {
        return readResponse();
    }

    private long readResponse() {
        OrderService.pause(600_000);
        return 0;
    }
}
