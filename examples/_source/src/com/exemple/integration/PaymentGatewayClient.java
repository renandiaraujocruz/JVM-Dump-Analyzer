package com.exemple.integration;

import com.exemple.order.OrderService;

/** Polls the gateway until the payment settles. The gateway never answers, so the thread sits on the same stack. */
public class PaymentGatewayClient {
    private volatile boolean settled;

    public void awaitSettlement(String paymentId) {
        while (!settled) {
            OrderService.pause(500);
        }
    }
}
