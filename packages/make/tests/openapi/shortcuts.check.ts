import books from "./examples/books.generated";
import events from "./examples/events.generated";
import dates from "./examples/dates.generated";

async function checkShortcuts() {
    const list = books.listBooks({ limit: 1 })((book) => ({ label: book.title }));
    const title: string = (await list)[0].label;
    const lazyTitle: string = (await list.$lazy())[0].label;
    const stream: AsyncIterable<{ id: string }> = await events.onEvent((e) => ({ id: e.id }));
    const datesList: Date[][] = await dates.getNestedDates;
    // @ts-expect-error Only the selected alias is present.
    (await list)[0].title;
    // @ts-expect-error Required body fields are missing.
    books.createBooks({});
    // @ts-expect-error Unknown operation.
    books.missing();
    // @ts-expect-error The list is not a single book.
    (await list).label;
}
