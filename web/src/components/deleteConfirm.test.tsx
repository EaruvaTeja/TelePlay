// W5.5.1: one delete dialog for single and batch delete, with the design's copy, Cancel focused
// first, Escape closing it, and "Deleting…" while the request runs.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteConfirmModal from "./DeleteConfirmModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const text = () => host.textContent ?? "";
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("W5.5.1 one delete dialog", () => {
  it("single delete uses the design's title, sentence and button", () => {
    act(() => root.render(<DeleteConfirmModal type="file" name="Movie.mkv" count={1} onConfirm={() => {}} onClose={() => {}} />));
    expect(text()).toContain("Delete this video?");
    expect(text()).toContain("Movie.mkv");
    expect(text()).toContain("This video will be removed from your library and Telegram. This can’t be undone.");
    expect(host.querySelector(".scrim.open .dialog")).not.toBeNull();
    expect(host.querySelector(".file-name")?.textContent).toBe("Movie.mkv");
    expect(button("Delete video")).toBeDefined();
  });

  it("batch delete uses the same dialog with the plural copy", () => {
    act(() => root.render(<DeleteConfirmModal type="multiple" count={3} onConfirm={() => {}} onClose={() => {}} />));
    expect(text()).toContain("Delete 3 videos?");
    expect(text()).toContain("These 3 videos will be removed from your library and Telegram. This can’t be undone.");
    expect(host.querySelector(".scrim.open .dialog")).not.toBeNull();
    expect(host.querySelector(".file-name")).toBeNull();
    expect(button("Delete videos")).toBeDefined();
  });

  it("does not dismiss when the long-press release lands on the scrim", () => {
    const onClose = vi.fn();
    act(() => root.render(<DeleteConfirmModal type="file" name="a.mkv" onConfirm={() => {}} onClose={onClose} />));
    act(() => {
      host.querySelector(".scrim.open")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Cancel has focus first and Escape closes the dialog", async () => {
    const onClose = vi.fn();
    act(() => root.render(<DeleteConfirmModal type="file" name="a.mkv" onConfirm={() => {}} onClose={onClose} />));
    await act(async () => {
      await frame();
    });
    expect(document.activeElement).toBe(button("Cancel"));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("shows Deleting… while the request runs, then closes", async () => {
    const onClose = vi.fn();
    let finish!: () => void;
    const pending = new Promise<void>((r) => (finish = r));
    act(() => root.render(<DeleteConfirmModal type="multiple" count={2} onConfirm={() => pending} onClose={onClose} />));
    await act(async () => {
      button("Delete videos")!.click();
      await Promise.resolve();
    });
    expect(text()).toContain("Deleting…");
    expect(button("Deleting…")?.disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await pending;
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the confirmation open when the caller reports a retryable failure", async () => {
    const onClose = vi.fn();
    act(() => root.render(
      <DeleteConfirmModal
        type="file"
        name="a.mkv"
        onConfirm={async () => false}
        onClose={onClose}
      />,
    ));
    await act(async () => {
      button("Delete video")!.click();
      await Promise.resolve();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector(".scrim.open .dialog")).not.toBeNull();
  });
});

describe("U2.5.2 focus when the dialog closes", () => {
  it("returns focus to the control that opened it", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Delete selected";
    document.body.appendChild(opener);
    opener.focus();
    act(() => root.render(<DeleteConfirmModal type="file" name="a.mkv" onConfirm={() => {}} onClose={() => {}} />));
    await act(async () => { await frame(); });
    act(() => root.unmount());
    expect(document.activeElement).toBe(opener);
    opener.remove();
    root = createRoot(host);
  });

  it("moves focus to the page heading when the opener was removed (the deleted card)", async () => {
    const heading = document.createElement("h1");
    heading.id = "pageTitle";
    heading.tabIndex = -1;
    document.body.appendChild(heading);
    const card = document.createElement("button");
    document.body.appendChild(card);
    card.focus();
    act(() => root.render(<DeleteConfirmModal type="file" name="a.mkv" onConfirm={() => {}} onClose={() => {}} />));
    await act(async () => { await frame(); });
    card.remove();
    act(() => root.unmount());
    expect(document.activeElement).toBe(heading);
    heading.remove();
    root = createRoot(host);
  });
});
