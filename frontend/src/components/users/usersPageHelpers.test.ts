import { describe, expect, it } from "vitest";
import { compareUsersByOnlineRecency, userLastOnlineAt } from "./usersPageHelpers";

describe("userLastOnlineAt & compareUsersByOnlineRecency", () => {
  it("выбирает максимальный timestamp из last_online_at, last_seen_server и online_servers", () => {
    expect(
      userLastOnlineAt({
        last_online_at: 1000,
        last_seen_server: { id: 1, name: "DE", last_seen: 2500 },
        online_servers: [{ id: 2, name: "NL", last_seen: 1800 }],
      }),
    ).toBe(2500);

    expect(
      userLastOnlineAt({
        last_online_at: 4000,
        last_seen_server: null,
        online_servers: [],
      }),
    ).toBe(4000);

    expect(userLastOnlineAt({})).toBe(0);
  });

  it("сортирует: сначала сейчас онлайн, затем по времени последнего онлайна, в конце без данных", () => {
    const users = [
      { id: 1, online: false, online_devices: 0, last_online_at: 0, last_seen_server: null, online_servers: [] },
      { id: 2, online: false, online_devices: 0, last_online_at: 1000, last_seen_server: null, online_servers: [] },
      { id: 3, online: true, online_devices: 1, last_online_at: 5000, last_seen_server: null, online_servers: [] },
      {
        id: 4,
        online: false,
        online_devices: 0,
        last_online_at: 0,
        last_seen_server: { id: 1, name: "DE", last_seen: 3000 },
        online_servers: [],
      },
      { id: 5, online: true, online_devices: 2, last_online_at: 4500, last_seen_server: null, online_servers: [] },
    ];

    const sorted = [...users].sort(compareUsersByOnlineRecency).map((u) => u.id);
    expect(sorted).toEqual([5, 3, 4, 2, 1]);
  });
});
