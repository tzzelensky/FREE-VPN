// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ConfigVaultPage from "../../pages/ConfigVaultPage";
import { ConfigVaultCheckProvider } from "./ConfigVaultCheckProvider";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps a single check running across sections and restores its final report on the current page", async () => {
  vi.useFakeTimers();
  let starts = 0;
  let completed = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (input === "/api/config-vault/check-all") {
      starts++;
      return Response.json({ total: 2 });
    }
    if (input !== "/api/config-vault") return Response.json({});
    const keys = ["Стокгольм", "Лондон"].map((name, index) => ({
      id: index + 1,
      name,
      active: true,
      masked_uri: "vless://••••",
      last_check_at: index < completed ? "2026-01-01T10:00:00Z" : null,
      last_check_status: index < completed ? (index ? "unavailable" : "available") : "never",
      last_error: index === 1 && completed === 2 ? "Таймаут подключения к узлу" : null,
    }));
    return Response.json({ keys, check_all_running: starts > 0 && completed < keys.length });
  });

  await act(async () => {
    render(
      <MemoryRouter initialEntries={["/config-vault/keys"]}>
        <ConfigVaultCheckProvider>
          <div className="admin-shell">
            <Link to="/users">Пользователи</Link>
            <Routes>
              <Route path="/config-vault/:tab" element={<ConfigVaultPage />} />
              <Route path="/users" element={<h1>Пользователи</h1>} />
            </Routes>
          </div>
        </ConfigVaultCheckProvider>
      </MemoryRouter>,
    );
  });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Проверить все" }));
  });
  expect(screen.queryByRole("button", { name: "Закрыть" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Свернуть проверку ключей" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "Пользователи" }));

  completed = 1;
  await act(() => vi.advanceTimersByTimeAsync(800));
  const dock = screen.getByRole("button", { name: /Развернуть проверку ключей/ });
  expect(dock).toHaveTextContent("50%");
  fireEvent.click(dock);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 из 2");
  fireEvent.keyDown(window, { key: "Escape" });

  completed = 2;
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Проверка завершена/ }));
  fireEvent.click(screen.getByText("Лондон"));
  expect(screen.getByText("Таймаут подключения к узлу")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Свернуть проверку ключей" }));
  fireEvent.click(screen.getByRole("button", { name: /Развернуть проверку ключей/ }));
  expect(screen.getByText("Таймаут подключения к узлу")).toBeVisible();
  fireEvent.click(screen.getByText("Закрыть"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Пользователи" })).toBeVisible();
  expect(starts).toBe(1);
});
