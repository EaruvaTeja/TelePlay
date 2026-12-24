// U2.8.3 — the delete dialog: copy, keyboard contract, busy and error states, retry.
// Real React rendering in jsdom (same pattern as ConnectionError.test.tsx).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteConfirmModal from "./DeleteConfirmModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.style.overflow = "";
});

function render(props: Partial<React.ComponentProps<typeof DeleteConfirmModal>> = {}) {
  const onConfirm = props.onConfirm ?? vi.fn();
  const onClose = props.onClose ?? vi.fn();
  act(() =>
    root.render(
      <DeleteConfirmModal type="file" name="Harbour Lights.mkv" onConfirm={onConfirm} onClose={onClose} {...props} />,
    ),
  );
  return { onConfirm, onClose };
}

const dialog = () => host.querySelector('[role="alertdialog"]') as HTMLElement;
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("DeleteConfirmModal copy", () => {
  it("names one video in plain language and shows its name in full", () => {
    render();
    expect(dialog().getAttribute("aria-labelledby")).toBe("hd-title");
    expect(host.querySelector("#hd-title")?.textContent).toBe("Delete this video?");
    expect(host.querySelector("#hd-body")?.textContent).toContain("removed from your library and Telegram");
    expect(host.querySelector(".file-name")?.textContent).toBe("Harbour Lights.mkv");
  });

  it("uses the count for a batch", () => {
    render({ type: "multiple", count: 3, name: undefined });
    expect(host.querySelector("#hd-title")?.textContent).toBe("Delete 3 videos?");
    expect(host.querySelector("#hd-body")?.textContent).toContain("3 videos");
    expect(host.querySelector(".file-name")).toBeNull();
  });

  it("opens with Cancel as the first action and Delete as the destructive one", () => {
    render();
    const actions = host.querySelectorAll<HTMLButtonElement>(".dialog-actions button");
    expect(actions[0].textContent).toBe("Cancel");
    expect(actions[1].textContent).toBe("Delete video");
    expect(actions[1].classList.contains("danger")).toBe(true);
  });
});

describe("DeleteConfirmModal keyboard", () => {
  it("Escape and Back close the dialog", () => {
    const { onClose } = render();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("Tab moves between Cancel and Delete without leaving the dialog", () => {
    // jsdom has no layout, so the modal's visible-button filter needs a stand-in box.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    render();
    const cancel = button("Cancel")!;
    const confirm = button("Delete video")!;
    cancel.focus();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    expect(document.activeElement).toBe(confirm);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
    expect(document.activeElement).toBe(cancel);
  });

  it("locks page scroll while open and restores it on close", () => {
    document.body.style.overflow = "auto";
    render();
    expect(document.body.style.overflow).toBe("hidden");
    act(() => root.unmount());
    root = createRoot(host);
    expect(document.body.style.overflow).toBe("auto");
  });
});

describe("DeleteConfirmModal confirm flow", () => {
  it("a synchronous confirm closes the dialog", async () => {
    const onConfirm = vi.fn(() => undefined);
    const { onClose } = render({ onConfirm });
    await act(async () => { button("Delete video")!.click(); await tick(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("returning false keeps the dialog open", async () => {
    const { onClose } = render({ onConfirm: () => false });
    await act(async () => { button("Delete video")!.click(); await tick(); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("while the request is pending the buttons are locked and the label says Deleting", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const { onClose } = render({ onConfirm: () => pending });
    await act(async () => { button("Delete video")!.click(); await tick(); });
    expect(dialog().getAttribute("aria-busy")).toBe("true");
    expect(button("Cancel")!.disabled).toBe(true);
    expect(button("Deleting…")!.disabled).toBe(true);
    // Escape does nothing while the delete is running.
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { finish(); await tick(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a failed request shows the message and offers Try again, which can succeed", async () => {
    let attempt = 0;
    // The delete route answers 502 with a message from the server.
    const httpError = {
      response: { status: 502, data: { detail: { code: "TELEGRAM_DELETE_FAILED", message: "Could not delete the file from Telegram. Nothing was removed; please retry." } } },
    };
    const onConfirm = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw httpError;
    });
    const { onClose } = render({ onConfirm });

    await act(async () => { button("Delete video")!.click(); await tick(); });
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Nothing was removed; please retry.");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { button("Try again")!.click(); await tick(); });
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a network failure with no server answer says the server could not be reached", async () => {
    const { onClose } = render({ onConfirm: async () => { throw new Error("socket closed"); } });
    await act(async () => { button("Delete video")!.click(); await tick(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not reach the server");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a controlled error from the parent is shown and offers Try again", () => {
    render({ error: "Could not reach the server" });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not reach the server");
    expect(button("Try again")).toBeDefined();
  });
});
