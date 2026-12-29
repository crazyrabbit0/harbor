// Built into the macOS and Linux test packages only: runs in the main window what scripts/move-test.mjs asks for.
const SCRIPT = "http://127.0.0.1:9334";
const pause = () => new Promise((done) => setTimeout(done, 400));

async function work() {
  for (;;) {
    try {
      const { id, js } = await (await fetch(SCRIPT)).json();
      if (js) {
        const reply = { id };
        try {
          reply.value = await (0, eval)(js);
        } catch (error) {
          reply.error = String(error);
        }
        await fetch(SCRIPT, { method: "POST", body: JSON.stringify(reply) });
      }
    } catch {
      await pause();
    }
    await pause();
  }
}

if (location.search === "" && window.__TAURI_INTERNALS__?.metadata.currentWindow.label === "main")
  void work();
