package com.exemple.storage;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/** Allocates direct buffers for uploads and keeps them in a list: native memory outside the Java heap grows. */
public final class BlobBuffers {
    private static final List<ByteBuffer> RETAINED = new ArrayList<>();

    private BlobBuffers() { }

    public static void allocateMiB(int mib) {
        for (int i = 0; i < mib; i++) RETAINED.add(ByteBuffer.allocateDirect(1024 * 1024));
    }

    public static int count() { return RETAINED.size(); }
}
