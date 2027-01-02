<script lang="ts">
    import aws_exports from "#src/aws-config";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import OrgName from "#src/OrgName.svelte";
    import { Badge, Card, CardBody } from "#src/ui/index.js";
    import { logout, sleep } from "#src/utils.js";
    import { beginCognitoLogin, cognitoLogout } from "#src/utilHosted.js";
    import {
        developerMode,
        nowDate,
        pushMessage,
        raceConfig,
        roleMap,
        theme,
        userAuthTime,
        userEmail,
        userId,
    } from "#src/stores.js";
    const { getRoleList } = require("#src/routes/routeAccess.js");
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    interface CognitoHostedConfig {
        aws_user_pools_hosted_client_id: string;
        hosted_url: string;
    }

    const cognitoConfig = aws_exports as CognitoHostedConfig;
    const entityFactory = new EntityFactory({});
    let redirecting: boolean = false;
    // Logging out clears the email before the browser leaves the page, so the
    // card needs to remember which way it is going.
    let redirectText = "";
    $: emailHash = $userEmail ? entityFactory.getHashFromEmail($userEmail) : "";

    // The backend returns global and organization roles as one list.
    let roles: string[] = [];
    $: roles = getRoleList({
        raceConfig: $raceConfig,
        roleMap: $roleMap,
        userEmail: $userEmail,
    });
    // "starterLimited" -> "Starter Limited"
    function roleLabel(role: string): string {
        const words = role.replace(/([a-z])([A-Z])/g, "$1 $2");
        return words.charAt(0).toUpperCase() + words.slice(1);
    }

    function hostedLogoutUrl(): string {
        const u = new URL(document.URL);
        const clientId = `client_id=${cognitoConfig.aws_user_pools_hosted_client_id}`;
        const encodedRedir = encodeURIComponent(`${u.origin}/`);
        return `${cognitoConfig.hosted_url}/logout?${clientId}&logout_uri=${encodedRedir}`;
    }
    const logoutUrl = hostedLogoutUrl();
    function loginAge(authTime: number, now: Date): string {
        const elapsedDays = Math.max(
            0,
            Math.floor((now.getTime() / 1000 - authTime) / 86400)
        );
        if (elapsedDays === 0) return "today";
        if (elapsedDays === 1) return "1 day ago";
        return `${elapsedDays} days ago`;
    }
    async function clickedLogout(): Promise<void> {
        redirectText = "Logging out";
        redirecting = true;
        logout();
        cognitoLogout();
        await sleep(300);
        window.location.href = logoutUrl;
    }
    async function clickedLogin(): Promise<void> {
        redirectText = "Opening login page";
        redirecting = true;
        try {
            await beginCognitoLogin();
        } catch (error) {
            redirecting = false;
            pushMessage({
                text: "Unable to start login. Please try again.",
                type: "error",
            });
        }
    }
</script>

<Card class="login-card mx-auto mt-4 shadow-sm">
    <CardBody class="p-4">
        {#if redirecting}
            <div class="text-center" role="status">
                <h4 class="mb-4">{redirectText}…</h4>
                <div class="login-action">
                    <SpinnerButton spinning>Please wait</SpinnerButton>
                </div>
            </div>
        {:else if $userEmail}
            <div class="text-center">
                <div
                    class="avatar mx-auto mb-3"
                    style="background-color: {$theme}"
                    aria-hidden="true"
                >
                    {$userEmail.charAt(0).toUpperCase()}
                </div>
                <div class="text-muted">Logged in as</div>
                <h4 class="wrap-anywhere mb-0">{$userEmail}</h4>
            </div>
            <dl class="details my-4">
                {#if $userAuthTime}
                    <dt>Last login</dt>
                    <dd>{loginAge($userAuthTime, $nowDate)}</dd>
                {/if}
                {#if roles.length}
                    <dt>Organization</dt>
                    <dd><OrgName orgIz={$raceConfig.orgIz} /></dd>
                    <dt>Roles</dt>
                    <dd class="roles">
                        {#each roles as role (role)}
                            <Badge color="secondary">{roleLabel(role)}</Badge>
                        {/each}
                    </dd>
                {/if}
                <dt>User ID</dt>
                <dd class="wrap-anywhere">{$userId}</dd>
                {#if $developerMode}
                    <dt>Email hash</dt>
                    <dd class="wrap-anywhere">{emailHash}</dd>
                {/if}
            </dl>
            <div class="login-action">
                <SpinnerButton onClick={clickedLogout}>Logout</SpinnerButton>
            </div>
        {:else}
            <div class="text-center">
                <img class="logo mb-3" src="RR1cm144-v4.png" alt="RR1" />
                <h4>Log in to RR1</h4>
                <p class="text-muted mb-4">
                    You'll continue to our login page, hosted by Amazon (AWS),
                    then return to the app.
                </p>
            </div>
            <div class="login-action">
                <SpinnerButton onClick={clickedLogin}>Login</SpinnerButton>
            </div>
            <p class="text-muted text-center small mt-3 mb-0">
                Just watching? You can view races without logging in.
            </p>
        {/if}
    </CardBody>
</Card>

<style>
    :global(.login-card) {
        max-width: 26rem;
    }
    .login-action :global(button) {
        margin: 0;
        padding: 0.6rem;
        width: 100%;
    }
    .logo {
        height: 72px;
        width: 72px;
    }
    .avatar {
        align-items: center;
        border-radius: 50%;
        color: white;
        display: flex;
        font-size: 1.75rem;
        height: 64px;
        justify-content: center;
        width: 64px;
    }
    .details {
        border-bottom: 1px solid #dee2e6;
        border-top: 1px solid #dee2e6;
        display: grid;
        gap: 0.5rem 1rem;
        grid-template-columns: auto minmax(0, 1fr);
        padding: 0.75rem 0;
    }
    .details dt {
        color: #6c757d;
        font-weight: normal;
    }
    .details dd {
        margin: 0;
        text-align: right;
    }
    .details .roles {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem;
        justify-content: flex-end;
    }
    .wrap-anywhere {
        overflow-wrap: anywhere;
    }
</style>
