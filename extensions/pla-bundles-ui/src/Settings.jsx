// Card on Discounts > PLA Bundles discount. Bundles are managed in Apps > PLA Bundles (extensions/pla-bundles-home);
// this card only lists them and links there, so there is one place to edit and no two editors overwriting each other.
import '@shopify/ui-extensions/preact';
import { render } from 'preact';

export default async () => {
  render(<Card />, document.body);
};

function Card() {
  let bundles = [];
  try {
    bundles = JSON.parse(shopify.data.metafields.find((m) => m.key === 'function-configuration')?.value || '{}').bundles || [];
  } catch {
    // unreadable config: the app home shows the error
  }
  const on = bundles.filter((b) => b.active !== false).length;
  return (
    <s-function-settings>
      <s-stack gap="small">
        <s-heading>PLA Bundles</s-heading>
        <s-paragraph>
          This discount runs every bundle ({bundles.length} bundles, {on} not paused). Create, edit, pause or delete bundles in the app.
        </s-paragraph>
        <s-stack direction="inline">
          <s-button variant="primary" href="app:">Open PLA Bundles</s-button>
        </s-stack>
        <s-text color="subdued">Leave Eligibility, dates and Combinations on this page as they are.</s-text>
      </s-stack>
    </s-function-settings>
  );
}
