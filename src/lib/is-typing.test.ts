import { isTyping } from "./is-typing";

function el(html: string, selector?: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return (selector ? host.querySelector(selector) : host.firstElementChild) as HTMLElement;
}

afterEach(() => {
  document.body.innerHTML = "";
});

it.each([
  ["input", "<input />"],
  ["textarea", "<textarea></textarea>"],
  ["select", "<select></select>"],
])("is true in a %s", (_name, html) => {
  expect(isTyping(el(html))).toBe(true);
});

it("is true in a contenteditable element", () => {
  expect(isTyping(el('<div contenteditable="true">x</div>'))).toBe(true);
});

it("is true inside a nested contenteditable editor", () => {
  expect(isTyping(el('<div contenteditable="true"><p><span>x</span></p></div>', "span"))).toBe(
    true,
  );
});

it("is false on a button, the body and null", () => {
  expect(isTyping(el("<button>x</button>"))).toBe(false);
  expect(isTyping(document.body)).toBe(false);
  expect(isTyping(null)).toBe(false);
});
