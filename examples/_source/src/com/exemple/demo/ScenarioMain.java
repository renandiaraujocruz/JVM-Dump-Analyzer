package com.exemple.demo;

import com.exemple.audit.AuditLog;
import com.exemple.batch.ImportJob;
import com.exemple.catalog.PriceCache;
import com.exemple.catalog.ProductCatalog;
import com.exemple.config.FeatureFlags;
import com.exemple.integration.PaymentGatewayClient;
import com.exemple.inventory.InventoryService;
import com.exemple.jobs.ReconciliationJob;
import com.exemple.legacy.LegacyFileHandle;
import com.exemple.notify.NotificationSender;
import com.exemple.order.OrderService;
import com.exemple.payment.PaymentLedger;
import com.exemple.plugins.PluginLoader;
import com.exemple.pricing.DiscountEngine;
import com.exemple.session.SessionRegistry;
import com.exemple.shipping.ShippingQuoteClient;
import com.exemple.storage.BlobBuffers;
import com.exemple.web.ProductHandler;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Reproduces one problem per run so that real JVM tools (jstack, jcmd, kill -3) can capture it.
 * Usage: java com.exemple.demo.ScenarioMain &lt;scenario&gt; [spring|jboss|websphere]
 * Phased scenarios wait for /tmp/phase2 (created by the collection script) before growing a second time.
 */
public final class ScenarioMain {
    private ScenarioMain() { }

    public static void main(String[] args) throws Exception {
        String scenario = args[0];
        Stack stack = Stack.of(args.length > 1 ? args[1] : "spring");
        ThreadPoolExecutor workers = stack.workers(scenario.equals("pool-saturated") ? 10 : 12);
        switch (scenario) {
            case "deadlock-sync" -> {
                OrderService orders = new OrderService();
                InventoryService inventory = new InventoryService(orders);
                orders.setInventory(inventory);
                workers.execute(() -> orders.placeOrder("ORD-1001"));
                workers.execute(() -> inventory.restock("SKU-77"));
                OrderService.pause(500);
                for (int i = 0; i < 3; i++) workers.execute(() -> orders.placeOrder("ORD-20" + Thread.currentThread().getId()));
            }
            case "deadlock-juc" -> {
                OrderService orders = new OrderService();
                InventoryService inventory = new InventoryService(orders);
                orders.setInventory(inventory);
                workers.execute(() -> orders.placeOrderWithLocks("ORD-1001"));
                workers.execute(() -> inventory.restockWithLocks("SKU-77"));
            }
            case "contention" -> {
                PriceCache cache = new PriceCache();
                workers.execute(() -> cache.priceOf("SKU-1"));
                OrderService.pause(300);
                for (int i = 0; i < 7; i++) workers.execute(() -> cache.priceOf("SKU-2"));
            }
            case "log-contention" -> {
                for (int i = 0; i < 8; i++) {
                    int n = i;
                    workers.execute(() -> AuditLog.record("checkout-" + n));
                }
            }
            case "no-holder" -> {
                PaymentLedger ledger = new PaymentLedger();
                workers.execute(ledger::settleBatch);
                OrderService.pause(300);
                for (int i = 0; i < 5; i++) workers.execute(() -> ledger.post("PAY-" + System.nanoTime()));
            }
            case "class-init" -> {
                for (int i = 0; i < 5; i++) workers.execute(() -> FeatureFlags.isEnabled("new-checkout"));
            }
            case "stuck-poll" -> workers.execute(() -> new PaymentGatewayClient().awaitSettlement("PAY-42"));
            case "hot-loop" -> workers.execute(() -> new DiscountEngine().bestCombination(20));
            case "event-loop" -> {
                for (int i = 1; i <= 4; i++) {
                    LinkedBlockingQueue<Runnable> tasks = new LinkedBlockingQueue<>();
                    if (i == 3) tasks.add(() -> new ProductHandler().getProduct("SKU-9"));
                    stack.eventLoop(i, () -> runLoop(tasks)).start();
                }
            }
            case "finalizer" -> {
                for (int round = 0; round < 20; round++) {
                    for (int i = 0; i < 200; i++) new LegacyFileHandle().size();
                    System.gc();
                    OrderService.pause(100);
                }
            }
            case "scheduling" -> {
                ScheduledThreadPoolExecutor scheduler = new ScheduledThreadPoolExecutor(1, r -> {
                    Thread t = new Thread(r, "scheduling-1");
                    t.setDaemon(true);
                    return t;
                });
                scheduler.scheduleWithFixedDelay(new ReconciliationJob(), 0, 1, TimeUnit.SECONDS);
            }
            case "pool-saturated" -> {
                ShippingQuoteClient carrier = new ShippingQuoteClient();
                for (int i = 0; i < 15; i++) workers.execute(() -> carrier.quote("01310-100"));
            }
            case "session-leak" -> {
                while (true) {
                    for (int i = 0; i < 1500; i++) SessionRegistry.login("user" + i);
                    OrderService.pause(1000);
                }
            }
            case "heap-retainers" -> {
                ProductCatalog.loadAll(6000);
                Thread importer = new Thread(new ImportJob(9000), "batch-import-1");
                importer.setDaemon(true);
                importer.start();
            }
            case "gc-floor" -> {
                for (int round = 0; ; round++) {
                    for (int i = 0; i < 400; i++) SessionRegistry.login("user" + i);
                    List<byte[]> garbage = new ArrayList<>();
                    for (int i = 0; i < 200; i++) garbage.add(new byte[16 * 1024]);
                    if (round % 2 == 1) System.gc();
                    OrderService.pause(700);
                }
            }
            case "gc-overhead" -> {
                // A report cache that keeps most of the heap live (-Dlive.mb) while requests churn short-lived data.
                int liveMb = Integer.getInteger("live.mb", 36);
                List<byte[]> live = new ArrayList<>();
                for (int i = 0; i < liveMb * 64; i++) live.add(new byte[16 * 1024]);
                while (true) {
                    byte[][] churn = new byte[64][];
                    for (int i = 0; i < churn.length; i++) churn[i] = new byte[8 * 1024];
                    if (churn[0].length == 0) live.clear();
                }
            }
            case "direct-buffers" -> {
                BlobBuffers.allocateMiB(16);
                awaitPhase2();
                BlobBuffers.allocateMiB(96);
            }
            case "thread-leak" -> {
                for (int i = 0; i < 40; i++) NotificationSender.sendAsync("order shipped " + i);
                awaitPhase2();
                for (int i = 0; i < 400; i++) NotificationSender.sendAsync("order shipped " + i);
            }
            case "classloader-leak" -> {
                PluginLoader.reload(200);
                awaitPhase2();
                PluginLoader.reload(4000);
            }
            case "container-limit" -> {
                ProductCatalog.loadAll(2000);
            }
            default -> throw new IllegalArgumentException("unknown scenario " + scenario);
        }
        awaitShutdown();
    }

    /** The main thread waits for a shutdown signal on a queue, like a server's main thread (seen as idle). */
    private static void awaitShutdown() throws InterruptedException {
        new LinkedBlockingQueue<Object>().take();
    }

    private static void runLoop(LinkedBlockingQueue<Runnable> tasks) {
        try {
            while (true) tasks.take().run();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static void awaitPhase2() {
        while (!Files.exists(Path.of("/tmp/phase2"))) OrderService.pause(200);
    }
}
