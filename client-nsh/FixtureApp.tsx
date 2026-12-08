// Test harness: mounts the real Library against stubbed NAS routes (see Fixture.test.tsx).
import { effect, mount, signal } from "nsh";
import { Window } from "nsh/desktop";
import { Library } from "./src/library";
import { SynologyPhotos } from "./src/synology";

const client = new SynologyPhotos({
  url: "http://127.0.0.1:5099",
  account: "fixture",
  password: "fixture-pass",
  pageSize: 120,
});

function Fixture() {
  const ready = signal(false);
  effect(() => {
    void (async () => {
      await client.login();
      ready.set(true);
    })();
  });
  return (
    <If when={ready()}>
      <Library client={client} />
    </If>
  );
}

mount(() => (
  <Window id="main" title="SynPhoNeo fixture">
    {Fixture}
  </Window>
));
