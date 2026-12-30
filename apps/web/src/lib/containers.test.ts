import type { ContainerView } from "@hub/core";
import { expect, it } from "vitest";
import { createContainerWatch } from "./containers";

it("flags a container that stays stopped or keeps crashing, not one being updated or covered by a check", async () => {
  const c = (name: string, status: ContainerView["status"], detail: string): ContainerView => ({ node: "core-01", name, image: "x", status, detail });
  let round = 0;
  let down = false;
  const watch = createContainerWatch(
    async () => {
      round++;
      if (down) return { containers: [], errors: [{ node: "core-01", message: "no answer" }] };
      return {
        errors: [],
        containers: [
          c("nginx", "failed", "Exited (1) 3 minutes ago"),
          c("gitea", "failed", "Exited (1) 3 minutes ago"),
          c("sonarr", round < 3 ? "failed" : "up", round < 3 ? "Exited (0) 5 seconds ago" : "Up 2 minutes"),
          round % 2 ? c("looper", "slow", "Restarting (1) 5 seconds ago") : c("looper", "up", "Up 2 seconds"),
        ],
      };
    },
    () => [{ name: "Gitea", node: "core-01" }],
  );
  const names = async () => (await watch.read()).map((i) => [i.title, i.statusLabel]);
  for (let i = 0; i < 4; i++) await watch.look();
  expect(await names()).toEqual([]);
  await watch.look();
  expect(await names()).toEqual([["nginx", "Stopped"]]);
  for (let i = 0; i < 4; i++) await watch.look();
  expect(await names()).toEqual([["nginx", "Stopped"], ["looper", "Keeps restarting"]]);
  // Docker not answering says nothing about the containers, so what was known stays.
  down = true;
  await watch.look();
  expect(await names()).toHaveLength(2);
});
