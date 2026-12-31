import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("react-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-dom")>()), createPortal: (children: unknown) => children }));
vi.stubGlobal("document", { body: {} });

import AllUsersPage from "@/features/directory/pages/UsersPage";
import { UsersPageActions } from "@/features/directory/components/users-page-actions";

const noop = () => undefined;
const actions = (tab: "trainees" | "teams") => renderToStaticMarkup(<UsersPageActions tab={tab} onUpload={noop} onExport={noop} onCreateTeam={noop} />);

describe("the buttons in the header of All Users", () => {
  it("the Users tab has Upload users and Export all user info", () => {
    const html = actions("trainees");
    expect(html).toContain("Upload users");
    expect(html).toContain("Export all user info");
    expect(html).not.toContain("Create team");
    expect(html.indexOf("Upload users")).toBeLessThan(html.indexOf("Export all user info"));
  });

  it("the Teams tab has Create team and no Upload users", () => {
    const html = actions("teams");
    expect(html).toContain("Create team");
    expect(html).not.toContain("Upload users");
    expect(html).not.toContain("Export all user info");
  });

  it("the page opens on the Users tab, with the Upload button in its header and no upload dialog yet", () => {
    const html = renderToStaticMarkup(<AllUsersPage />);
    expect(html).toContain("All Users");
    expect(html).toContain("Upload users");
    expect(html).toContain("Export all user info");
    expect(html).not.toContain("Create team");
    expect(html).not.toContain('role="dialog"');
  });

  it("the page uses these buttons for both tabs, opens the upload dialog from the Upload button, and reads the list again when the dialog finishes", () => {
    const page = readFileSync("src/features/directory/pages/UsersPage.tsx", "utf8");
    expect(page).toMatch(/<UsersPageActions tab=\{tab\} onUpload=\{\(\) => setUploadOpen\(true\)\}/);
    expect(page).toMatch(/\{uploadOpen && <UploadUsersDialog onClose=\{\(\) => setUploadOpen\(false\)\} onFinished=\{uploadFinished\} \/>\}/);
    // the same key that reloads the list after Edit and Archive also reloads the Central R&D filter values
    expect(page).toMatch(/const uploadFinished = \(message: string\) => \{\s*setUploadOpen\(false\);\s*setReloadKey\(\(k\) => k \+ 1\);\s*if \(message\) toast\(message\);/);
    expect(page).toMatch(/\}, \[central, reloadKey\]\);/);
  });
});
