import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, exec, appHome, checking, setShared } from "herdr";
import * as fs from "fs/promises";
import * as path from "path";

async function readRegistry() {
  const regPath = path.join(appHome(), "telegram-remote.json");
  try {
    return JSON.parse(await fs.readFile(regPath, "utf8"));
  } catch {
    return null;
  }
}

async function runDaemon(action) {
  const reg = await readRegistry();
  if (!reg?.daemonScript) {
    return { ok: false, configured: false, running: false, error: "Mod no vinculado (ejecuta 'npm run install:herdr')." };
  }
  const res = await exec("node", [reg.daemonScript, action], { timeout: 10000 });
  try {
    return JSON.parse(res.stdout || "{}");
  } catch {
    return { ok: res.code === 0, running: false, error: res.stderr || res.stdout };
  }
}

export default class TelegramRemoteView extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.loading = true;
    this.busy = false;
    this.status = null;
    this.notice = "";
    if (checking()) return;
    this.refresh(cx);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      this.status = await runDaemon("status");
      this.loading = false;
      cx.notify();
    });
  }

  runAction(action, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const res = await runDaemon(action);
      this.status = await runDaemon("status");
      this.notice = res.error || (res.running ? `Bot activo (PID ${res.pid}).` : "Bot detenido.");
      setShared("telegramRemote.rev", Date.now());
      this.busy = false;
      cx.notify();
    });
  }

  render(_cx) {
    const t = theme();
    const st = this.status;
    const btn = (id, label, primary, onClick) =>
      h_flex()
        .id(id)
        .h(28)
        .px(12)
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
        .text_size(12)
        .cursor_pointer()
        .hover((s) => s.opacity(0.88))
        .on_click(onClick)
        .child(label);

    return v_flex()
      .id("telegram-remote-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          closeOverlay(props().overlay);
          cx.stop_propagation();
        }
      })
      .size_full()
      .p(16)
      .gap(12)
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().flex_1().text_size(15).font_semibold().child("Herdr Telegram Remote"))
          .child(
            div()
              .id("tg-close")
              .px(8)
              .h(26)
              .flex()
              .items_center()
              .rounded(6)
              .text_size(11.5)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click(() => closeOverlay(props().overlay))
              .child("Esc"),
          ),
      )
      .child(
        v_flex()
          .p(12)
          .gap(6)
          .rounded(8)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .child(
            div()
              .text_size(12.5)
              .font_semibold()
              .child(
                this.loading
                  ? "Comprobando estado del daemon..."
                  : !st?.configured
                    ? "Falta configurar .env (ejecuta npm run setup)"
                    : st?.running
                      ? `Bot conectado en segundo plano (PID ${st.pid})`
                      : "Bot configurado pero detenido",
              ),
          )
          .when(Boolean(this.notice), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(this.notice)))
          .when(Boolean(st?.logFile), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(`Log: ${st.logFile}`))),
      )
      .child(
        h_flex()
          .gap(8)
          .child(btn("tg-start", st?.running ? "Asegurar activo" : "Iniciar bot", true, (_e, cx) => this.runAction("start", cx)))
          .child(btn("tg-stop", "Detener bot", false, (_e, cx) => this.runAction("stop", cx)))
          .child(btn("tg-refresh", "Actualizar", false, (_e, cx) => this.refresh(cx))),
      )
      .child(
        v_flex()
          .flex_1()
          .p(12)
          .gap(4)
          .rounded(8)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .child(div().text_size(12).font_semibold().text_color(t.muted).child("Cómo vincular por primera vez"))
          .child(div().text_size(11.5).text_color(t.dim).child("1. Crea tu bot en @BotFather en Telegram."))
          .child(div().text_size(11.5).text_color(t.dim).child("2. Ejecuta 'npm run setup' en la carpeta del repo."))
          .child(div().text_size(11.5).text_color(t.dim).child("3. Desde entonces arrancará automáticamente cada vez que abras Herdr.")),
      );
  }
}
