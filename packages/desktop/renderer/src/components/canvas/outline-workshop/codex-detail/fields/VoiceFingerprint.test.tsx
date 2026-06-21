// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CharacterVoiceSchema } from "@muses/writing-contracts";
import { VoiceFingerprint } from "./VoiceFingerprint.js";

afterEach(() => cleanup());

type CharacterVoice = NonNullable<
  import("@muses/writing-contracts").CharacterCodexEntry["data"]["voice"]
>;

const voice: CharacterVoice = {
  forbiddenWords: ["卧槽", "OK"],
  catchphrases: ["依我看——"],
  dialectHints: ["江南旧白"],
  sentenceLength: "medium",
  formalityLevel: 3,
};

describe("VoiceFingerprint", () => {
  it("renders ChipLists for forbiddenWords, catchphrases, dialectHints", () => {
    render(<VoiceFingerprint value={voice} onChange={() => {}} />);
    expect(screen.getByText("卧槽")).toBeDefined();
    expect(screen.getByText("依我看——")).toBeDefined();
    expect(screen.getByText("江南旧白")).toBeDefined();
  });

  it("renders sentenceLength segment with current selection", () => {
    render(<VoiceFingerprint value={voice} onChange={() => {}} />);
    const medium = screen.getByText("medium");
    expect(medium.className).toContain("on");
  });

  it("renders formalityLevel slider with correct fill width", () => {
    render(<VoiceFingerprint value={voice} onChange={() => {}} />);
    const slider = document.querySelector(".slider");
    expect(slider).not.toBeNull();
    const fill = slider?.querySelector(".fill") as HTMLElement;
    // level 3: ((3-1)/(5-1))*100 = 50%
    expect(fill.style.width).toBe("50%");
  });

  it("fires onChange with new sentenceLength when segment clicked", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={voice} onChange={onChange} />);
    fireEvent.click(screen.getByText("short"));
    expect(onChange).toHaveBeenCalledOnce();
    const arg = onChange.mock.calls[0]![0];
    expect(arg.sentenceLength).toBe("short");
    expect(arg.forbiddenWords).toEqual(["卧槽", "OK"]);
  });

  it("fires onChange with new formalityLevel when slider clicked", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={voice} onChange={onChange} />);
    const slider = document.querySelector(".slider") as HTMLElement;
    // Click at ~80% position (level 4)
    fireEvent.click(slider, { clientX: 200 });
    expect(onChange).toHaveBeenCalledOnce();
    const arg = onChange.mock.calls[0]![0];
    expect(arg.formalityLevel).toBeGreaterThanOrEqual(1);
    expect(arg.formalityLevel).toBeLessThanOrEqual(5);
  });

  it("fires onChange when forbiddenWords chip removed", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={voice} onChange={onChange} />);
    const removeBtn = screen.getAllByRole("button", { name: /移除/ })[0]!;
    fireEvent.click(removeBtn);
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]![0].forbiddenWords).toEqual(["OK"]);
  });

  it("emits a value that passes CharacterVoiceSchema.parse", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={voice} onChange={onChange} />);
    fireEvent.click(screen.getByText("long"));
    CharacterVoiceSchema.parse(onChange.mock.calls[0]![0]);
  });

  it("shows empty state when value is undefined", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={undefined} onChange={onChange} />);
    // No chips rendered
    expect(screen.queryByText("卧槽")).toBeNull();
    // But segment and slider still render
    expect(screen.getByText("short")).toBeDefined();
    expect(document.querySelector(".slider")).not.toBeNull();
  });

  it("emits valid CharacterVoice from undefined when segment clicked", () => {
    const onChange = vi.fn();
    render(<VoiceFingerprint value={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByText("mixed"));
    expect(onChange).toHaveBeenCalledOnce();
    const arg = onChange.mock.calls[0]![0];
    expect(arg.sentenceLength).toBe("mixed");
    CharacterVoiceSchema.parse(arg);
  });
});
