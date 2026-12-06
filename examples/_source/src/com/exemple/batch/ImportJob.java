package com.exemple.batch;

import com.exemple.order.OrderService;
import java.util.ArrayList;
import java.util.List;

/** Reads the whole import file into memory before processing it. The list is held by a local variable of run(). */
public class ImportJob implements Runnable {
    private final int rows;

    public ImportJob(int rows) { this.rows = rows; }

    @Override
    public void run() {
        List<ImportRow> pending = readWholeFile();
        processSlowly(pending);
    }

    private List<ImportRow> readWholeFile() {
        List<ImportRow> rowsRead = new ArrayList<>();
        for (int i = 0; i < rows; i++) rowsRead.add(new ImportRow(i, new byte[256]));
        return rowsRead;
    }

    private void processSlowly(List<ImportRow> pending) {
        OrderService.pause(600_000);
        if (pending.isEmpty()) throw new IllegalStateException();
    }

    public record ImportRow(int line, byte[] payload) { }
}
