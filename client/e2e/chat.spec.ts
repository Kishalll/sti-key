import { addStickers, expect, messageBox, sent, test, texts } from "./fixtures";
import { webpBytes } from "../test/fixtures";

test.describe("Sticker strip", () => {
  test.beforeEach(async ({ panel, whatsapp }) => {
    await addStickers(panel, ["cat", "cat_laugh", "scary_cat", "dog"]);
    await whatsapp.bringToFront();
    await messageBox(whatsapp).click();
  });

  test("typing a tag lists matches, exact first", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("\\cat");
    const strip = whatsapp.locator("#stikey-floating-picker .stikey-item");
    await expect(strip).toHaveCount(3);
    await expect(strip.first()).toHaveAccessibleName("\\cat");
    await expect(whatsapp.locator(".stikey-tag")).toContainText("1/3");
  });

  test("Enter sends exactly one sticker, with its own bytes, and no text", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("\\dog");
    await expect(whatsapp.getByRole("button", { name: "\\dog" })).toBeVisible();
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toHaveText("Sent");
    expect(await sent(whatsapp)).toEqual([
      { chat: "board@g.us", quoted: null, asSticker: true, bytes: [...webpBytes({ seed: 4 })] },
    ]);
    expect(await texts(whatsapp)).toEqual([]);
    await expect(messageBox(whatsapp)).toHaveText("");
  });

  test("mid-sentence, only the tag is removed", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("ok \\dog");
    await expect(whatsapp.getByRole("button", { name: "\\dog" })).toBeVisible();
    await whatsapp.keyboard.press("Tab");
    await expect(whatsapp.getByRole("status")).toHaveText("Sent");
    expect((await messageBox(whatsapp).innerText()).trim()).toBe("ok");
  });

  test("arrows and hover choose, a click sends", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("\\cat");
    const tag = whatsapp.locator(".stikey-tag");
    await expect(tag).toContainText("1/3");
    await whatsapp.keyboard.press("ArrowRight");
    await expect(tag).toContainText("\\cat_laugh");
    await whatsapp.keyboard.press("ArrowLeft");
    await whatsapp.keyboard.press("ArrowLeft");
    await expect(tag).toContainText("\\scary_cat");
    await whatsapp.getByRole("button", { name: "\\cat_laugh" }).hover();
    await expect(tag).toContainText("\\cat_laugh");
    await whatsapp.getByRole("button", { name: "\\cat_laugh" }).click();
    await expect(whatsapp.getByRole("status")).toHaveText("Sent");
    expect((await sent(whatsapp))[0].bytes).toEqual([...webpBytes({ seed: 2 })]);
  });

  test("Esc and a click elsewhere close it without sending", async ({ whatsapp }) => {
    const strip = whatsapp.locator("#stikey-floating-picker");
    await whatsapp.keyboard.type("\\cat");
    await expect(strip).toBeVisible();
    await whatsapp.keyboard.press("Escape");
    await expect(strip).toBeHidden();
    await whatsapp.keyboard.type("_");
    await expect(strip).toBeVisible();
    await whatsapp.locator("#messages").click();
    await expect(strip).toBeHidden();
    expect(await sent(whatsapp)).toEqual([]);
  });

  test("text that isn't a known tag is sent as normal", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("a\\dog");
    await whatsapp.keyboard.press("Enter");
    await expect.poll(() => texts(whatsapp)).toEqual(["a\\dog"]);
    expect(await sent(whatsapp)).toEqual([]);
  });

  test("HTML in a tag shows as text and never runs", async ({ panel, whatsapp }) => {
    const tag = 'evil"><img/src="x"onerror="document.title=1">';
    await panel.bringToFront();
    // Rename takes any text, like a backup someone else made
    await panel.getByRole("button", { name: "Rename \\dog" }).click();
    await panel.getByLabel("New tag").fill(tag);
    await panel.getByLabel("New tag").press("Enter");
    await expect(panel.getByRole("button", { name: "Send \\evil" })).toBeVisible();
    await panel.getByRole("button", { name: "Rename \\cat", exact: true }).click();
    await panel.getByLabel("New tag").fill("evil_twin");
    await panel.getByLabel("New tag").press("Enter");
    await expect(panel.getByRole("button", { name: "Send \\evil_twin" })).toBeVisible();

    await whatsapp.bringToFront();
    await messageBox(whatsapp).click();
    await whatsapp.keyboard.type("\\evil");
    const items = whatsapp.locator(".stikey-item");
    await expect(items).toHaveCount(2);
    // Both places that show a tag: the first render and the hover update
    for (const i of [0, 1, 0]) {
      await items.nth(i).hover();
      await expect(whatsapp.locator("#stikey-floating-picker img")).toHaveCount(2);
    }
    await expect(whatsapp.locator(".stikey-tag")).toContainText("\\evil");
    await expect(whatsapp).toHaveTitle("Fake WhatsApp");
  });

  test("a reply quotes that message and closes the reply bar", async ({ whatsapp }) => {
    await whatsapp.getByRole("button", { name: "Reply to text" }).click();
    await whatsapp.keyboard.type("\\dog");
    await expect(whatsapp.getByRole("button", { name: "\\dog" })).toBeVisible();
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toHaveText("Sent");
    expect((await sent(whatsapp))[0].quoted).toBe("TEXT");
    await expect(whatsapp.locator("#reply-bar")).toBeHidden();
  });

  test("waits for WhatsApp, then shows its failure", async ({ whatsapp }) => {
    await whatsapp.evaluate(() => Object.assign((window as any).fake, { delay: 1000, result: "ERROR_NETWORK" }));
    await whatsapp.keyboard.type("\\dog");
    await expect(whatsapp.getByRole("button", { name: "\\dog" })).toBeVisible();
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toHaveText("Sending...");
    await expect(whatsapp.getByRole("status")).toHaveText(/Couldn't send: WhatsApp lost the connection/);
  });
});

test.describe("\\save", () => {
  test.beforeEach(async ({ whatsapp }) => {
    await messageBox(whatsapp).click();
  });

  test("with a name saves the replied sticker and sends no text", async ({ whatsapp, panel }) => {
    await whatsapp.bringToFront();
    await whatsapp.getByRole("button", { name: "Reply to sticker" }).click();
    await whatsapp.keyboard.type("\\save party_cat");
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toHaveText("Saved as \\party_cat");
    expect(await texts(whatsapp)).toEqual([]);
    await expect(whatsapp.locator("#reply-bar")).toBeHidden();
    await expect(panel.getByRole("button", { name: "Send \\party_cat" })).toBeVisible();
  });

  test("without a name asks for one, Enter keeps it", async ({ whatsapp }) => {
    await whatsapp.getByRole("button", { name: "Reply to sticker" }).click();
    await whatsapp.keyboard.type("\\save");
    await whatsapp.keyboard.press("Enter");
    const name = whatsapp.getByRole("textbox", { name: "Sticker tag" });
    await expect(name).toBeFocused();
    await whatsapp.keyboard.type("my cat!");
    await expect(name).toHaveValue("mycat");
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toHaveText("Saved as \\mycat");
  });

  test("Esc in the popup saves as untitled", async ({ whatsapp }) => {
    await whatsapp.getByRole("button", { name: "Reply to sticker" }).click();
    await whatsapp.keyboard.type("\\save");
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("textbox", { name: "Sticker tag" })).toBeFocused();
    await whatsapp.keyboard.press("Escape");
    await expect(whatsapp.getByRole("status")).toHaveText("Saved as \\untitled1");
  });

  test("explains itself without a reply or on a normal message", async ({ whatsapp }) => {
    await whatsapp.keyboard.type("\\save x");
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toContainText("Reply to a sticker");
    await whatsapp.getByRole("button", { name: "Reply to text" }).click();
    await whatsapp.keyboard.press("Enter");
    await expect(whatsapp.getByRole("status")).toContainText("That's not a sticker");
    expect(await texts(whatsapp)).toEqual([]);
  });
});
