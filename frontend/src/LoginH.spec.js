import { render, screen, fireEvent } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginH from "#src/LoginH.svelte";
import { beginCognitoLogin } from "#src/utilHosted.js";
import {
    developerMode,
    orgMap,
    raceConfig,
    roleMap,
    userJwtStore,
} from "#src/stores.js";

vi.mock("#src/utilHosted.js", () => ({
    beginCognitoLogin: vi.fn(),
    cognitoLogout: vi.fn(),
}));

const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (claims) =>
    `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.x`;

describe("LoginH", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        userJwtStore.set("");
        developerMode.set(false);
        orgMap.set({ Spring: { orgName: "Springfield" } });
        raceConfig.set({ orgIz: "Spring", baseUrl: "/app" });
        roleMap.set({});
    });

    it("offers login, and offers it again when login cannot start", async () => {
        beginCognitoLogin.mockRejectedValue(new Error("offline"));
        render(LoginH);

        await fireEvent.click(screen.getByRole("button", { name: "Login" }));

        expect(beginCognitoLogin).toHaveBeenCalledOnce();
        expect(
            await screen.findByRole("button", { name: "Login" })
        ).toBeTruthy();
    });

    it("shows who is logged in, with the email hash only for developers", async () => {
        userJwtStore.set(
            jwt({
                email: "racer@example.com",
                "cognito:username": "user-1",
                auth_time: Math.floor(Date.now() / 1000) - 60,
                exp: 4102444800,
            })
        );
        render(LoginH);

        expect(screen.getByText("racer@example.com")).toBeTruthy();
        expect(screen.getByText("user-1")).toBeTruthy();
        expect(screen.getByText("today")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Logout" })).toBeTruthy();
        expect(screen.queryByText("Email hash")).toBeNull();
        expect(screen.queryByText("Roles")).toBeNull();

        developerMode.set(true);
        expect(await screen.findByText("Email hash")).toBeTruthy();
    });

    it("shows the user's roles for the selected organization only", () => {
        userJwtStore.set(jwt({ email: "racer@example.com", exp: 4102444800 }));
        roleMap.set({
            "racer@example.com": {
                Spring: ["starterLimited", "Announcer"],
                Other: ["power"],
            },
        });
        render(LoginH);

        expect(screen.getByText("Springfield")).toBeTruthy();
        expect(screen.getByText("Starter Limited")).toBeTruthy();
        expect(screen.getByText("Announcer")).toBeTruthy();
        expect(screen.queryByText("Power")).toBeNull();
    });
});
