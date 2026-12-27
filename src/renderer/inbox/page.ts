import { create } from "zustand";

type Page = "new-tab" | "shortcuts";

/** What takes the place of the open email, if anything does. */
export const usePage = create<{ page: Page | null }>(() => ({ page: null }));

export const openPage = (page: Page) => usePage.setState({ page });
export const closePage = () => usePage.setState({ page: null });
