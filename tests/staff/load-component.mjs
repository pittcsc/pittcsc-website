import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const gatsbyRequire = createRequire(require.resolve("gatsby/package.json"));
const { transformFileSync } = gatsbyRequire("@babel/core");

export function loadComponent(file, overrides = {}) {
  const path = require.resolve(`../../src/components/staff/${file}`);
  const { code } = transformFileSync(path, {
    babelrc: false,
    configFile: false,
    presets: [gatsbyRequire.resolve("@babel/preset-react")],
    plugins: [
      gatsbyRequire.resolve("@babel/plugin-transform-modules-commonjs"),
    ],
  });
  const module = { exports: {} };
  const load = createRequire(path);
  new Function("require", "module", "exports", code)(
    (name) => (Object.hasOwn(overrides, name) ? overrides[name] : load(name)),
    module,
    module.exports,
  );
  return module.exports.default;
}
