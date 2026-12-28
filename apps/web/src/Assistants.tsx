// Settings › AI assistants: connecting an AI app people have themselves (MCP).
// It can look in one tree, and suggest. For owners.

import { locale, rich } from "./words";
import { say, type Marked, t, msg } from "@atavus/model";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, keepFile, trees, type AssistantKey, type NewAssistant, type TreeRow } from "./api";
import { ToolPage } from "./Menus";
import { Dialog, Field } from "./editors";
import { here, TREE } from "./tree-address";
import { who } from "./me";

const day = (at: string) => new Date(at).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
type Asking = { do: "add" } | { do: "made"; k: NewAssistant } | { do: "take"; k: AssistantKey };

const ASK = [
  msg("Who are my closest ancestors without parents?"), msg("Read this scan. What does it say about Anna Berg?"), msg("Which facts about my grandfather have no source?"), msg("Could these two be the same person? What speaks against it?"),
];
const KEY = "x-atavus-key", json = (x: object) => JSON.stringify(x, null, 2);
interface App { id: string; name: string; what: Marked; /** What to do; `copy` goes in the box below. */ how: (k: NewAssistant, name: string) => { steps: ReactNode[]; copy?: string } }
/** From the documentation of each, December 2026. */
const APPS: App[] = [
  { id: "desktop", name: "Claude Desktop", what: msg("Claude, on Windows and Mac"), how: () => ({ steps: [t("Save the extension with the button below."), <>{rich("In Claude, open Settings › <a>Desktop app</a>, at the bottom of the menu, and choose <b>Manage</b> beside Extensions. In some versions Extensions is in the menu itself.", { a: (s) => <em>{s}</em>, b: (s) => <em>{s}</em> })}</>, t("Drag the file onto that page, and choose Install. Opening the file with a double-click can work too."), t("Begin a new chat and ask about your family.")] }) },
  { id: "code", name: "Claude Code", what: msg("Claude, for those who use a terminal"), how: (k, n) => ({ steps: [t("Run this once in a terminal. It then works in every folder."), t("Begin a new session and ask about your family.")], copy: `claude mcp add --transport http --scope user ${n} ${k.address} --header "${KEY}: ${k.key}"` }) },
  { id: "lm", name: "LM Studio", what: msg("Models on your own computer"), how: (k, n) => ({ steps: [t("Open mcp.json: in the program tab, choose Install, then Edit mcp.json."), t("Put this in. If there is something under mcpServers already, add only the inner part."), t("Choose a model that can use tools, and turn the connection on in the chat.")], copy: json({ mcpServers: { [n]: { url: k.address, headers: { [KEY]: k.key } } } }) }) },
  { id: "vscode", name: "VS Code", what: msg("GitHub Copilot, with models from several companies"), how: (k, n) => ({ steps: [<>{rich("Press Ctrl+Shift+P and choose <a>MCP: Open User Configuration</a>.", { a: (s) => <em>{s}</em> })}</>, t("Put this in. If there is something under servers already, add only the inner part.")], copy: json({ servers: { [n]: { type: "http", url: k.address, headers: { [KEY]: k.key } } } }) }) },
  { id: "codex", name: "Codex", what: msg("ChatGPT's models, on your computer"), how: (k, n) => ({ steps: [t("Add this at the end of the file config.toml, in the folder .codex in your home folder.")], copy: `[mcp_servers.${n}]\nurl = "${k.address}"\nhttp_headers = { "${KEY}" = "${k.key}" }` }) },
  { id: "opencode", name: "OpenCode", what: msg("The model you choose, also your own"), how: (k, n) => ({ steps: [t("Run this once in a terminal.")], copy: `opencode mcp add ${n} --url ${k.address} --header '${KEY}=${k.key}'` }) },
  { id: "other", name: "", what: msg("Any that can use an MCP server by its address"), how: (k) => ({ steps: [t("Add an MCP server of the kind “HTTP” or “Streamable HTTP”, with this address and header. Where only a token can be given, the key works as that too.")], copy: t("Address: {address}\nHeader:  {key}: {key}", { address: k.address, KEY, key: k.key }) }) },
];

/** Shown once, with the key in it. */
function Made({ k, several, onClose }: { k: NewAssistant; several: boolean; onClose: () => void }) {
  const [app, setApp] = useState(APPS[0]!), [copied, setCopied] = useState(false), [error, setError] = useState<string>(), box = useRef<HTMLTextAreaElement>(null);
  const { steps, copy } = app.how(k, several ? k.called : "atavus");
  const take = async () => { try { await navigator.clipboard.writeText(copy!); setCopied(true); } catch { box.current?.select(); setCopied(document.execCommand("copy")); } }; // the clipboard is only there over https
  return (
    <Dialog title={t("Connect {name}", { name: k.name })} wide readOnly onClose={onClose} onSave={() => {}}>
      <Field label={t("Which app?")}><select value={app.id} onChange={(e) => { setApp(APPS.find((a) => a.id === e.target.value)!); setCopied(false); setError(undefined); }}>{APPS.map((a) => <option key={a.id} value={a.id}>{a.name || t("Another app")} ({say(a.what)})</option>)}</select></Field>
      <ol className="as-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      {copy ? <div className="as-copy"><textarea ref={box} readOnly spellCheck={false} aria-label={t("To copy")} rows={Math.min(11, copy.split("\n").length + 1)} value={copy} onFocus={(e) => e.target.select()} /><button type="button" className="primary" onClick={() => void take()}>{copied ? t("Copied") : t("Copy")}</button></div>
        : <p><button type="button" className="primary" onClick={() => void api.assistantExtension(k).then((f) => { keepFile(f, "atavus.mcpb"); setError(undefined); }, (e) => setError(errorText(e)))}>{t("Save the extension")}</button></p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted small">{copy ? !who.login ? t("The key is in this text, so don't give it to others. It is shown only now: if you lose it, disconnect and connect again. Atavus must be open while the assistant works. On your own computer nobody signs in, so the key guides the assistant but can't lock it in; on a server it does.") : t("The key is in this text, so don't give it to others. It is shown only now: if you lose it, disconnect and connect again.") : !who.login ? t("The key is in the file, so don't give it to others. It is shown only now: if you lose it, disconnect and connect again. Atavus must be open while the assistant works. On your own computer nobody signs in, so the key guides the assistant but can't lock it in; on a server it does.") : t("The key is in the file, so don't give it to others. It is shown only now: if you lose it, disconnect and connect again.")}</p>
    </Dialog>
  );
}

export function AssistantsPage({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<AssistantKey[]>(), [all, setAll] = useState<TreeRow[]>([]), [error, setError] = useState<string>(), [asking, setAsking] = useState<Asking>();
  const [form, setForm] = useState({ name: "", tree: "", suggest: true, living: false, address: "" });
  const load = useCallback(async () => { try { const [l, t] = await Promise.all([api.assistants(), trees.list()]); setList(l); setAll(t); setError(undefined); } catch (e) { setError(errorText(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const close = () => setAsking(undefined), treeName = (id: string) => all.find((t) => t.id === id)?.name ?? id;
  const begin = () => { setForm({ name: t("Claude"), tree: all.find((t) => TREE && t.id === here())?.id ?? all[0]!.id, suggest: true, living: false, address: location.origin }); setAsking({ do: "add" }); };
  return (
    <ToolPage name="ai-page" label={t("AI assistants")} onClose={onClose}>
      <div className="ck-top"><p className="as-lead">{t("Get help with your research from an AI assistant that knows your tree. It looks people up, reads your notes, sources and scans, and suggests what to add. You decide what goes in.")}</p>
        <button className="primary" disabled={!all.length} onClick={begin}>{t("Connect an assistant…")}</button></div>
      {!!list?.length && <h3>{t("Connected")}</h3>}
      {error && <p className="error" role="alert">{error}</p>}
      {!list ? !error && <div className="spinner" /> : list.length > 0 && <ul className="ck-list">{list.map((k) => (
        <li key={k.id}><div className="ck-main"><div><strong>{k.name}</strong> <span className="muted small">{treeName(k.tree)}</span></div>
          <div className="small">{k.suggest ? t("Can look and suggest") : t("Can only look")} · {k.living ? t("sees living people") : t("living people hidden")}</div>
          <div className="small muted">{k.seenAt ? t("Last used {date}", { date: day(k.seenAt) }) : t("Not used yet")}</div></div>
          <div className="dp-acts"><button className="danger-quiet" onClick={() => setAsking({ do: "take", k })}>{t("Disconnect…")}</button></div></li>
      ))}</ul>}
      <div className="as-about">
        <section><h3>{t("What you can ask")}</h3><ul>{ASK.map((x) => <li key={say(x)}>“{say(x)}”</li>)}</ul></section>
        <section><h3>{t("How it works")}</h3>
          <p>{t("You connect your AI app to one tree, once. Then just ask in a chat, in your own words. The app looks things up in Atavus when it needs to, reads scans, and gets a guide to careful research along with it.")}</p>
          <p>{t("It can never change the tree. What it suggests waits under Lists & charts › Suggestions until you say yes or no, with the source it is from and a scan if it has one. Check it like anyone's work: an AI can misread a record and still sound sure.")}</p></section>
      </div>
      <section className="as-fit"><h3>{t("Which apps fit")}</h3>
      <p>{rich("Those on your computer that can use <a>MCP</a>, a common way for AI apps to work with other programs:", { a: (s) => <em>{s}</em> })}</p>
      <table className="as-tools"><tbody>{APPS.map((a) => <tr key={a.id}><th scope="row">{a.name || t("Another app")}</th><td>{say(a.what)}</td></tr>)}</tbody></table>
      <p className="muted small">{t("As it was in December 2026. Sending a scan along with a suggestion works in Claude Desktop, and in apps that can run commands, such as Claude Code and Codex. The websites of Claude, ChatGPT and Gemini, and their apps on a phone, can't be connected: they would have to reach Atavus from the internet.")}</p></section>
      <div className="as-about">
        <section><h3>{t("On the internet, or on your own computer?")}</h3>
          <p>{rich("<a>A model on the internet</a> is the better researcher, above all with old handwriting. What it reads in your tree goes to the company that runs it. Living people are hidden from it unless you choose otherwise, and what you marked private is never shown.", { a: (s) => <strong>{s}</strong> })}</p>
          <p>{rich("<a>A model on your own computer</a>, with Ollama or LM Studio, keeps what it reads at home. It is slower and makes more mistakes, so use it for looking things up and check every date.", { a: (s) => <strong>{s}</strong> })}</p></section>
        <section><h3>{t("If you use a local model")}</h3>
          <ul><li>{t("Choose one that can use tools, and that can see pictures if it is to read scans.")}</li><li>{t("Give it a long memory: Ollama advises a context of at least 64,000. Its usual 4,000 on smaller graphics cards is too short for this work.")}</li><li>{t("That takes a strong graphics card. With less than 16 GB of its own memory, expect it to be slow or to lose the thread.")}</li><li>{t("Models marked “cloud” in Ollama run on the internet.")}</li></ul></section>
      </div>
      {asking?.do === "add" && (
        <Dialog title={t("Connect an assistant")} saveLabel={t("Next")} onClose={close} onSave={async () => {
          const k = await api.addAssistant(form);
          setAsking({ do: "made", k }); void load(); return false as const;
        }}>
          <div className="grid2">
            <Field label={t("Name")} hint={t("Shown with what it suggests")}><input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label={t("Tree")}><select value={form.tree} onChange={(e) => setForm({ ...form, tree: e.target.value })}>{all.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          </div>
          <fieldset className="pp-rights">
            <legend className="field-label">{t("What may it do?")}</legend>
            <label className="pp-right"><input type="radio" name="as-may" checked={form.suggest} onChange={() => setForm({ ...form, suggest: true })} /><span>{t("Look and suggest")}<span className="muted small">{t("Nothing changes until you approve it")}</span></span></label>
            <label className="pp-right"><input type="radio" name="as-may" checked={!form.suggest} onChange={() => setForm({ ...form, suggest: false })} /><span>{t("Only look")}</span></label>
            <label className="pp-right pp-living"><input type="checkbox" checked={form.living} onChange={(e) => setForm({ ...form, living: e.target.checked })} /><span>{t("Sees living people")}
              <span className="muted small">{form.living ? t("Names, dates, photos and notes of everyone may go to the company that runs the assistant. What is marked private is never shown.") : t("Off: someone living is only “Living”, without name, dates, photos or notes. What is marked private is never shown.")}</span></span></label>
          </fieldset>
          <Field label={t("Address of Atavus")} hint={t("As the computer with the AI app reaches it. Not one where another service asks you to sign in first")}><input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        </Dialog>
      )}
      {asking?.do === "made" && <Made k={asking.k} several={all.length > 1} onClose={close} />}
      {asking?.do === "take" && <Dialog title={t("Disconnect {name}?", { name: asking.k.name })} saveLabel={t("Disconnect")} saveDanger onClose={close} onSave={async () => { await api.removeAssistant(asking.k.id); void load(); }}><p>{t("It stops working at once. What was suggested stays. You can connect again with a new key, but this one can't be brought back. Take it out of the AI app too.")}</p></Dialog>}
    </ToolPage>
  );
}
