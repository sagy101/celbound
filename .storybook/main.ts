import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  stories: ["./stories/*.stories.tsx"],
  addons: ["@storybook/addon-a11y"],
  // Isolate the renderer before the application Vite plugins are instantiated.
  // TanStack Start and Nitro run server and migration hooks on the app build.
  framework: { name: "@storybook/react-vite", options: { builder: { viteConfigPath: null } } },
};
export default config;
