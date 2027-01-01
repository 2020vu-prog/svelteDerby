import axios from "axios";
import "#src/bootstrap4-look.css";
import { mount } from "svelte";
import { initializeAwsConfig } from "#src/aws-config";
import { clearExpiredSelection } from "#src/selectionExpiry.js";

async function startApp() {
    const response = await axios.get("/app/getAwsConfig", {
        params: { cache: "[AIV]{date}[/AIV]" },
    });
    initializeAwsConfig(response.data);
    await clearExpiredSelection(); // before App's stores read localStorage
    const { default: App } = await import("#src/App.svelte");

    return mount(App, {
        target: document.body,
        props: {
            name: "world",
        },
    });
}

startApp().catch((error) => {
    console.error("Unable to load deployment configuration", error);
});
