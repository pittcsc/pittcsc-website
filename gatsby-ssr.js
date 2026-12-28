export { wrapRootElement } from "./src/components/auth/AuthProvider";

// Gatsby does not emit a page's stylesheets in cascade order, which is global,
// then shared (gatsby-node.js), then the page's own.
export function onPreRenderHTML({ getHeadComponents, replaceHeadComponents }) {
  const rank = ({ props }) => {
    if (props["data-href"].startsWith("/app.")) return 0;
    return props["data-href"].startsWith("/shared-styles.") ? 1 : 2;
  };
  const head = getHeadComponents();
  const styles = head
    .filter(({ props }) => props?.["data-href"])
    .sort((a, b) => rank(a) - rank(b));
  replaceHeadComponents(
    head.map((component) =>
      component.props?.["data-href"] ? styles.shift() : component,
    ),
  );
}
