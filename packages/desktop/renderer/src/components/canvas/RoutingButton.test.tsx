// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { RoutingButton } from "./RoutingButton";

afterEach(() => cleanup());

describe("RoutingButton", () => {
  it("renders the 路由 label", () => {
    render(<RoutingButton isRoutingOpen={false} onToggleRouting={() => undefined} />);
    expect(screen.getByRole("button", { name: /路由/ })).toBeInTheDocument();
  });

  it("is active when open", () => {
    render(<RoutingButton isRoutingOpen={true} onToggleRouting={() => undefined} />);
    expect(screen.getByRole("button", { name: /路由/ })).toHaveClass("util-btn-active");
  });

  it("calls onToggleRouting on click", () => {
    const onToggle = vi.fn();
    render(<RoutingButton isRoutingOpen={false} onToggleRouting={onToggle} />);
    fireEvent.click(screen.getByRole("button", { name: /路由/ }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
