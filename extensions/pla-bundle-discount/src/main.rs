//! PLA Bundles discount function (deployed). Same rules as src/bundles.js + src/cart_lines_discounts_generate_run.js,
//! which stay as the readable reference and the admin price preview; tests/parity.test.js runs both on the same carts.
//! Rust because QuickJS spent ~65k instructions per cart line just reading the input (80 lines went over the 11M limit).
use shopify_function::prelude::*;
use shopify_function::wasm_api::Value;
use shopify_function::Result;
use std::process;

mod bundles;

#[typegen("schema.graphql", custom_scalar_overrides = {
    "ProductDiscountCandidateFixedAmount.amount" => ::std::string::String,
})]
pub mod schema {
    #[query("src/cart_lines_discounts_generate_run.graphql", custom_scalar_overrides = {
        "CartInput.discount.metafield.jsonValue" => ::shopify_function::wasm_api::Value,
    })]
    pub mod cart_lines_discounts_generate_run {}
}

use schema::cart_lines_discounts_generate_run::cart_input::cart::lines::Merchandise;

#[shopify_function]
fn cart_lines_discounts_generate_run(
    input: schema::cart_lines_discounts_generate_run::CartInput,
) -> Result<schema::CartLinesDiscountsGenerateRunResult> {
    let none = Ok(schema::CartLinesDiscountsGenerateRunResult { operations: vec![] });
    let config: &Value = match input.discount().metafield() {
        Some(m) => m.json_value(),
        None => return none,
    };
    if config.is_null() || !input.discount().discount_classes().contains(&schema::DiscountClass::Product) {
        return none;
    }

    let cfg = bundles::Config::read(config);
    // Reading input costs instructions per field: product ids only when some bundle picks products; line ids only for output.
    let picks = cfg.bundles.iter().any(|b| b.mix && b.collection_id.is_none());
    let cart_lines = input.cart().lines();
    let lines: Vec<bundles::Line> = cart_lines
        .iter()
        .enumerate()
        .filter_map(|(i, l)| match l.merchandise() {
            Merchandise::ProductVariant(v) => Some(bundles::Line {
                index: i,
                variant_id: v.id().as_str(),
                product_id: if picks { v.product().id().as_str() } else { "" },
                quantity: *l.quantity() as i64,
                cents: (l.cost().amount_per_quantity().amount().0 * 100.0).round() as i64,
                collections: v.in_collections().iter().filter(|c| *c.is_member()).map(|c| c.collection_id().as_str()).collect(),
            }),
            _ => None,
        })
        .collect();

    let today = input.shop().local_time().date();
    let plan = bundles::plan(&lines, &cfg.bundles, Some(today.as_str()));

    // Label per line: the bundle's own label when every bundle on that line shares it, else the config message ("BUNDLE").
    let labelled = cfg.bundles.iter().any(|b| b.label.is_some());
    let label_of = |k: usize| cfg.bundles[k].label.as_deref().unwrap_or(&cfg.message);
    let candidates: Vec<schema::ProductDiscountCandidate> = plan
        .into_iter()
        .filter(|p| p.cents > 0)
        .map(|p| {
            let first = label_of(p.owners[0]);
            let message = if labelled && p.owners.iter().all(|&k| label_of(k) == first) { first } else { cfg.message.as_str() };
            schema::ProductDiscountCandidate {
                message: Some(message.to_string()),
                targets: vec![schema::ProductDiscountCandidateTarget::CartLine(schema::CartLineTarget {
                    id: cart_lines[lines[p.line].index].id().clone(),
                    quantity: Some(p.quantity as i32),
                })],
                value: schema::ProductDiscountCandidateValue::FixedAmount(schema::ProductDiscountCandidateFixedAmount {
                    amount: format!("{}.{:02}", p.cents / 100, p.cents % 100),
                    applies_to_each_item: Some(false),
                }),
                associated_discount_code: None,
                prerequisites: None,
            }
        })
        .collect();

    if candidates.is_empty() {
        return none;
    }
    Ok(schema::CartLinesDiscountsGenerateRunResult {
        operations: vec![schema::CartOperation::ProductDiscountsAdd(schema::ProductDiscountsAddOperation {
            selection_strategy: schema::ProductDiscountSelectionStrategy::All,
            candidates,
        })],
    })
}

fn main() {
    log!("Please invoke a named export.");
    process::abort();
}
