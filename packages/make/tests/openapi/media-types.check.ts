import media from "./examples/media.generated";

async function checkMediaTypes() {
    const file = new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" });
    const blob = new Blob([new Uint8Array([4, 5])], { type: "application/octet-stream" });
    const buf = new ArrayBuffer(4);
    const bytes = new Uint8Array([6, 7, 8]);

    // Multipart upload accepts File, Blob, and Array<Blob | File>.
    const attach1: { ok: boolean } = await media.postAttachment({
        todoId: "t1",
        file,
        files: [file, blob],
    })(({ ok }) => ({ ok }));
    const attach2: { ok: boolean } = await media.postAttachment({
        todoId: "t1",
        file: blob,
    })(({ ok }) => ({ ok }));

    // @ts-expect-error Binary multipart field rejects plain string.
    media.postAttachment({ todoId: "t1", file: "not-a-file" });

    // Raw octet-stream body accepts File, Blob, ArrayBuffer, and Uint8Array on $body.
    const up1: { id: string } = await media.postUpload({ $body: file })(({ id }) => ({ id }));
    const up2: { size: number } = await media.postUpload({ $body: blob })(({ size }) => ({ size }));
    const up3: { id: string } = await media.postUpload({ $body: buf })(({ id }) => ({ id }));
    const up4: { id: string } = await media.postUpload({ $body: bytes })(({ id }) => ({ id }));

    // @ts-expect-error Raw octet-stream $body rejects plain string.
    media.postUpload({ $body: "raw-string" });

    // @ts-expect-error Raw octet-stream requires the $body wrapper.
    media.postUpload(file);

    // Raw text/* bodies use $body: string.
    const impText: { imported: number } = await media.postImportText({ $body: "line1\nline2" })(
        ({ imported }) => ({ imported }),
    );
    const impCsv: { imported: number } = await media.postImportCsv({ $body: "a,b\n1,2" })(
        ({ imported }) => ({ imported }),
    );

    // Non-JSON responses return raw types directly without a field-selection callback.
    const csv: string = await media.getExportCsv;
    const attachment: ArrayBuffer = await media.getAttachment({ id: "a1" });
    const pdf: ArrayBuffer = await media.getPdfReport;
    const deleted: void = await media.deleteAttachment({ id: "a1" });
    const cleared: void = await media.postClearCache;

    // Callback API preserves raw response types and JSON object field selection.
    const batch = await media((s) => ({
        csv: s.getExportCsv,
        attachment: s.getAttachment({ id: "a1" }),
        pdf: s.getPdfReport,
        deleted: s.deleteAttachment({ id: "a1" }),
        cleared: s.postClearCache,
        todo: s.getTodo({ id: "t1" })(({ title }) => ({ title })),
    }));
    const batchCsv: string = batch.csv;
    const batchAttachment: ArrayBuffer = batch.attachment;
    const batchPdf: ArrayBuffer = batch.pdf;
    const batchDeleted: void = batch.deleted;
    const batchCleared: void = batch.cleared;
    const batchTitle: string = batch.todo.title;

    // @ts-expect-error Unselected JSON field is not present.
    batch.todo.id;

    // Existing JSON object request + response field selection stays unchanged.
    const created: { id: string } = await media.postTodo({ title: "Write tests" })(({ id }) => ({ id }));
    // @ts-expect-error Required JSON body field is missing.
    media.postTodo({});

    void [
        attach1,
        attach2,
        up1,
        up2,
        up3,
        up4,
        impText,
        impCsv,
        csv,
        attachment,
        pdf,
        deleted,
        cleared,
        batchCsv,
        batchAttachment,
        batchPdf,
        batchDeleted,
        batchCleared,
        batchTitle,
        created,
    ];
}

export { checkMediaTypes };
