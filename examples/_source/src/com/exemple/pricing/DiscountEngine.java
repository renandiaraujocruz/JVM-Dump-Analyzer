package com.exemple.pricing;

/** Tries every combination of coupons for a cart: exponential work that keeps a CPU busy. */
public class DiscountEngine {
    public static volatile long sink;

    public long bestCombination(int coupons) {
        long best = Long.MAX_VALUE;
        while (true) {
            for (long mask = 0; mask < (1L << coupons); mask++) {
                best = Math.min(best, scoreCombination(mask));
            }
            sink = best;
        }
    }

    private long scoreCombination(long mask) {
        long score = 17;
        for (int i = 0; i < 24; i++) {
            if ((mask & (1L << i)) != 0) score = score * 31 + i;
        }
        return score;
    }
}
