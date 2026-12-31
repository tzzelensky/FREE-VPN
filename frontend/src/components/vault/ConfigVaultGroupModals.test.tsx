import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfigVaultGroupModals } from "./ConfigVaultGroupModals";
import type { ConfigVaultGroupDto } from "../../api";

const SAMPLE_GROUP: ConfigVaultGroupDto = {
  id: 10,
  name: "Подписка (sub.example.com)",
  keys_count: 5,
  source_url: "https://sub.example.com/abc",
  notify_on_expiry: false,
  cascade_only: true,
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
};

describe("ConfigVaultGroupModals SSR", () => {
  it("renders cascade_only checkbox with description in editGroup modal", () => {
    const html = renderToStaticMarkup(
      <ConfigVaultGroupModals
        busy={false}
        selectedCount={0}
        groups={[SAMPLE_GROUP]}
        bulkRenameOpen={false}
        bulkRemark=""
        setBulkRemark={vi.fn()}
        onCloseBulkRename={vi.fn()}
        onBulkRename={vi.fn()}
        groupMergeOpen={false}
        groupMergeName=""
        setGroupMergeName={vi.fn()}
        groupMergeCascadeOnly={false}
        setGroupMergeCascadeOnly={vi.fn()}
        onCloseGroupMerge={vi.fn()}
        onCreateGroup={vi.fn()}
        addToGroupOpen={false}
        onCloseAddToGroup={vi.fn()}
        onAddToGroup={vi.fn()}
        editGroup={SAMPLE_GROUP}
        formGroupName={SAMPLE_GROUP.name}
        setFormGroupName={vi.fn()}
        formGroupSourceUrl={SAMPLE_GROUP.source_url ?? ""}
        setFormGroupSourceUrl={vi.fn()}
        formGroupNotifyOnExpiry={false}
        setFormGroupNotifyOnExpiry={vi.fn()}
        formGroupCascadeOnly={true}
        setFormGroupCascadeOnly={vi.fn()}
        formGroupExpiryDate=""
        setFormGroupExpiryDate={vi.fn()}
        onCloseEditGroup={vi.fn()}
        onSaveGroupEdit={vi.fn()}
      />,
    );

    expect(html).toContain("Редактировать подписку");
    expect(html).toContain("Только каскад");
    expect(html).toContain("Все конфиги этой подписки идут только через каскад");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
  });

  it("renders cascade_only checkbox in groupMergeOpen modal", () => {
    const html = renderToStaticMarkup(
      <ConfigVaultGroupModals
        busy={false}
        selectedCount={3}
        groups={[]}
        bulkRenameOpen={false}
        bulkRemark=""
        setBulkRemark={vi.fn()}
        onCloseBulkRename={vi.fn()}
        onBulkRename={vi.fn()}
        groupMergeOpen={true}
        groupMergeName="Новая группа"
        setGroupMergeName={vi.fn()}
        groupMergeCascadeOnly={false}
        setGroupMergeCascadeOnly={vi.fn()}
        onCloseGroupMerge={vi.fn()}
        onCreateGroup={vi.fn()}
        addToGroupOpen={false}
        onCloseAddToGroup={vi.fn()}
        onAddToGroup={vi.fn()}
        editGroup={null}
        formGroupName=""
        setFormGroupName={vi.fn()}
        formGroupSourceUrl=""
        setFormGroupSourceUrl={vi.fn()}
        formGroupNotifyOnExpiry={false}
        setFormGroupNotifyOnExpiry={vi.fn()}
        formGroupCascadeOnly={false}
        setFormGroupCascadeOnly={vi.fn()}
        formGroupExpiryDate=""
        setFormGroupExpiryDate={vi.fn()}
        onCloseEditGroup={vi.fn()}
        onSaveGroupEdit={vi.fn()}
      />,
    );

    expect(html).toContain("Объединить в группу (3)");
    expect(html).toContain("Только каскад");
    expect(html).toContain("Конфиги этой группы идут только через каскад");
  });
});
