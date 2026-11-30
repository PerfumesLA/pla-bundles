//! Bundle math, line for line the same as src/bundles.js (read the rules there). Kept in step by tests/parity.test.js.
use shopify_function::wasm_api::Value;
use std::collections::{HashMap, HashSet};

pub struct Line<'a> {
    pub index: usize, // position in the input cart lines
    pub variant_id: &'a str,
    pub product_id: &'a str,
    pub quantity: i64,
    pub cents: i64,
    pub collections: Vec<&'a str>,
}

pub struct Component {
    pub variant_id: String,
    pub quantity: Option<i64>, // None = bad value (bundle skipped)
}

pub struct Bundle {
    pub mix: bool, // pooled: Mix & Match or tiered (volume); `tiered` tells them apart
    pub tiered: bool,
    pub fixed: bool,
    pub price: Option<i64>,
    pub percent: Option<i64>, // basis points, 1..=10000
    pub amount: Option<i64>,
    pub tiers: Option<Vec<(Option<i64>, Option<i64>)>>, // (quantity, basis points); None = bad value
    pub quantity: Option<i64>,
    pub collection_id: Option<String>,
    pub product_ids: Option<Vec<String>>,
    pub components: Option<Vec<Component>>,
    pub active: bool,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub label: Option<String>,
}

pub struct Config {
    pub message: String,
    pub bundles: Vec<Bundle>,
}

// Lenient reads: a bad field skips that bundle (like the JS), it never fails the whole function.
fn text(v: &Value) -> Option<String> {
    v.as_string().filter(|s| !s.is_empty())
}
fn list(v: &Value) -> Vec<Value> {
    (0..v.array_len().unwrap_or(0)).map(|i| v.get_at_index(i)).collect()
}
fn pos_int(v: &Value) -> Option<i64> {
    v.as_number().filter(|n| n.fract() == 0.0 && *n >= 1.0).map(|n| n as i64)
}
fn bp(v: &Value) -> Option<i64> {
    price(v).filter(|p| *p <= 10000)
}
fn price(v: &Value) -> Option<i64> {
    let n = match v.as_string() {
        Some(s) => s.trim().parse::<f64>().ok()?,
        None => v.as_number()?,
    };
    Some((n * 100.0).round() as i64).filter(|c| *c > 0)
}

impl Config {
    pub fn read(v: &Value) -> Config {
        let bundles = list(&v.get_obj_prop("bundles"))
            .iter()
            .map(|b| {
                let kind = b.get_obj_prop("type").as_string();
                let comps = b.get_obj_prop("components");
                let tiers = b.get_obj_prop("tiers");
                Bundle {
                    mix: matches!(kind.as_deref(), Some("mix") | Some("tiered")),
                    tiered: kind.as_deref() == Some("tiered"),
                    fixed: kind.as_deref() == Some("fixed"),
                    price: price(&b.get_obj_prop("price")),
                    percent: bp(&b.get_obj_prop("percentOff")),
                    amount: price(&b.get_obj_prop("amountOff")),
                    tiers: tiers.is_array().then(|| list(&tiers).iter().map(|t| (pos_int(&t.get_obj_prop("quantity")), bp(&t.get_obj_prop("percentOff")))).collect()),
                    quantity: pos_int(&b.get_obj_prop("quantity")),
                    collection_id: text(&b.get_obj_prop("collectionId")),
                    product_ids: b.get_obj_prop("productIds").is_array().then(|| list(&b.get_obj_prop("productIds")).iter().filter_map(|p| p.as_string()).collect()),
                    components: comps.is_array().then(|| {
                        list(&comps)
                            .iter()
                            .map(|c| {
                                let q = c.get_obj_prop("quantity");
                                Component {
                                    variant_id: c.get_obj_prop("variantId").as_string().unwrap_or_default(),
                                    quantity: if q.is_null() { Some(1) } else { pos_int(&q) },
                                }
                            })
                            .collect()
                    }),
                    active: b.get_obj_prop("active").as_bool() != Some(false),
                    starts_on: text(&b.get_obj_prop("startsOn")),
                    ends_on: text(&b.get_obj_prop("endsOn")),
                    label: text(&b.get_obj_prop("label")),
                }
            })
            .collect();
        Config { message: text(&v.get_obj_prop("message")).unwrap_or_else(|| "BUNDLE".to_string()), bundles }
    }
}

fn valid(b: &Bundle) -> bool {
    if b.tiered {
        return b.tiers.as_ref().is_some_and(|t| !t.is_empty() && t.iter().all(|(q, p)| q.is_some() && p.is_some()));
    }
    (b.price.is_some() || b.percent.is_some() || b.amount.is_some())
        && if b.mix {
            b.quantity.is_some()
        } else {
            b.fixed && b.components.as_ref().is_some_and(|c| !c.is_empty() && c.iter().all(|c| c.quantity.is_some()))
        }
}

/// What a group of `total` cents saves: set price, % off (rounded down) or $ off (at most the total). Same as offerSaving in JS.
fn offer_saving(b: &Bundle, total: i64) -> i64 {
    match (b.price, b.percent, b.amount) {
        (Some(p), _, _) => total - p,
        (None, Some(bp), _) => total * bp / 10000,
        (None, None, Some(a)) => a.min(total),
        _ => 0,
    }
}

fn is_live(b: &Bundle, today: Option<&str>) -> bool {
    if !b.active {
        return false;
    }
    let Some(today) = today.filter(|t| !t.is_empty()) else { return true };
    !(b.starts_on.as_deref().is_some_and(|s| today < s)) && !(b.ends_on.as_deref().is_some_and(|e| today > e))
}

fn in_mix(b: &Bundle, l: &Line) -> bool {
    match (&b.collection_id, &b.product_ids) {
        (Some(c), _) => l.collections.contains(&c.as_str()),
        (None, Some(p)) => p.iter().any(|p| p == l.product_id),
        _ => false,
    }
}

struct Unit {
    line: usize,
    cents: i64,
    used: bool,
}

pub struct Planned {
    pub line: usize,
    pub quantity: i64,
    pub cents: i64,
    pub owners: Vec<usize>, // indexes into config bundles, first use first
}

pub fn plan(lines: &[Line], all: &[Bundle], today: Option<&str>) -> Vec<Planned> {
    let live: Vec<usize> = (0..all.len()).filter(|&k| valid(&all[k]) && is_live(&all[k], today)).collect();
    let mut fixed: Vec<usize> = live.iter().copied().filter(|&k| all[k].fixed).collect();
    fixed.sort_by(|&a, &b| all[b].price.cmp(&all[a].price)); // stable, like JS
    let mix: Vec<usize> = live.iter().copied().filter(|&k| all[k].mix).collect();

    let mut by_variant: HashMap<&str, Vec<usize>> = HashMap::new();
    for &k in &fixed {
        for c in all[k].components.as_ref().unwrap() {
            by_variant.entry(c.variant_id.as_str()).or_default();
        }
    }
    let picked: HashSet<&str> = mix
        .iter()
        .filter(|&&k| all[k].collection_id.is_none())
        .flat_map(|&k| all[k].product_ids.iter().flatten().map(|s| s.as_str()))
        .collect();
    let mut units: Vec<Unit> = Vec::new();
    let mut span: Vec<(usize, usize)> = vec![(0, 0); lines.len()]; // units of each line: units[a..b]
    for (li, l) in lines.iter().enumerate() {
        let in_fixed = by_variant.contains_key(l.variant_id);
        if !in_fixed && (l.cents <= 0 || (l.collections.is_empty() && !picked.contains(l.product_id))) {
            continue;
        }
        span[li] = (units.len(), units.len() + l.quantity.max(0) as usize);
        for _ in 0..l.quantity.max(0) {
            if in_fixed {
                by_variant.get_mut(l.variant_id).unwrap().push(units.len());
            }
            units.push(Unit { line: li, cents: l.cents, used: false });
        }
    }

    let mut out: Vec<Planned> = Vec::new();
    let mut slot: Vec<Option<usize>> = vec![None; lines.len()];
    let mut add = |units: &[Unit], group: &[usize], saving: i64, bundle: usize| {
        // Floor of each unit's share, then the cents left to the biggest remainders (ties: first unit). saving <= total.
        let total: i64 = group.iter().map(|&u| units[u].cents).sum();
        let mut cuts: Vec<i64> = group.iter().map(|&u| saving * units[u].cents / total).collect();
        let rest: Vec<i64> = group.iter().map(|&u| saving * units[u].cents % total).collect();
        let mut left = saving - cuts.iter().sum::<i64>();
        let mut by_rest: Vec<usize> = (0..group.len()).collect();
        by_rest.sort_by(|&a, &b| rest[b].cmp(&rest[a]).then(a.cmp(&b)));
        let mut i = 0;
        while left > 0 {
            cuts[by_rest[i]] += 1;
            i += 1;
            left -= 1;
        }
        for (k, &u) in group.iter().enumerate() {
            let line = units[u].line;
            let s = *slot[line].get_or_insert_with(|| {
                out.push(Planned { line, quantity: 0, cents: 0, owners: vec![] });
                out.len() - 1
            });
            let p = &mut out[s];
            p.quantity += 1;
            p.cents += cuts[k];
            if !p.owners.contains(&bundle) {
                p.owners.push(bundle);
            }
        }
    };

    for &k in &fixed {
        let b = &all[k];
        let mut need: Vec<(&str, i64)> = Vec::new();
        for c in b.components.as_ref().unwrap() {
            let q = c.quantity.unwrap();
            match need.iter_mut().find(|(v, _)| *v == c.variant_id) {
                Some(n) => n.1 += q,
                None => need.push((c.variant_id.as_str(), q)),
            }
        }
        let free: Vec<Vec<usize>> = need.iter().map(|(v, _)| by_variant[v].iter().copied().filter(|&u| !units[u].used).collect()).collect();
        let copies = free.iter().zip(&need).map(|(f, (_, n))| f.len() as i64 / n).min().unwrap_or(0);
        for j in 0..copies {
            let mut group: Vec<usize> = Vec::new();
            for (f, (_, n)) in free.iter().zip(&need) {
                group.extend_from_slice(&f[(j * n) as usize..((j + 1) * n) as usize]);
            }
            let saving = offer_saving(b, group.iter().map(|&u| units[u].cents).sum::<i64>());
            if saving <= 0 {
                break;
            }
            for &u in &group {
                units[u].used = true;
            }
            add(&units, &group, saving, k);
        }
    }

    // Same order as the JS stable sort of units by price: lines by price (stable), then each line's units in order.
    // Membership is checked once per line, not per unit (a 200-line cart can hold 1,000+ units).
    let mut by_price: Vec<usize> = (0..lines.len()).filter(|&li| lines[li].cents > 0 && span[li].1 > span[li].0).collect();
    by_price.sort_by(|&x, &y| lines[y].cents.cmp(&lines[x].cents));
    let pool: Vec<Vec<usize>> = mix
        .iter()
        .map(|&k| {
            by_price
                .iter()
                .filter(|&&li| in_mix(&all[k], &lines[li]))
                .flat_map(|&li| span[li].0..span[li].1)
                .filter(|&u| !units[u].used)
                .collect()
        })
        .collect();
    let mut seen = vec![false; units.len()];
    let mut overlap = false;
    for p in &pool {
        for &u in p {
            overlap |= std::mem::replace(&mut seen[u], true);
        }
    }
    let ids: Vec<usize> = (0..mix.len()).collect();
    // shortcut: more than 6 overlapping Mix & Match bundles try only the config order (7! orders would cost too much).
    let orders = if overlap && mix.len() <= 6 { permutations(&ids) } else { vec![ids] };
    // Score every order without allocating (QuickJS-era lesson: this loop is the hot path), then replay the best one.
    let mut taken = vec![false; units.len()];
    let mut free: Vec<usize> = Vec::with_capacity(units.len());
    let mut run = |order: &[usize], keep: &mut dyn FnMut(&[usize], i64, usize)| -> i64 {
        taken.iter_mut().for_each(|t| *t = false);
        let mut saving = 0;
        for &i in order {
            let b = &all[mix[i]];
            free.clear();
            free.extend(pool[i].iter().copied().filter(|&u| !taken[u]));
            if b.tiered {
                let total: i64 = free.iter().map(|&u| units[u].cents).sum();
                let s = b.tiers.as_ref().unwrap().iter().filter(|(q, _)| free.len() as i64 >= q.unwrap()).map(|(_, p)| total * p.unwrap() / 10000).max().unwrap_or(0);
                if s > 0 {
                    for &u in free.iter() {
                        taken[u] = true;
                    }
                    keep(&free, s, mix[i]);
                    saving += s;
                }
                continue;
            }
            let q = b.quantity.unwrap() as usize;
            let mut k = 0;
            while k + q <= free.len() {
                let group = &free[k..k + q];
                let s = offer_saving(b, group.iter().map(|&u| units[u].cents).sum::<i64>());
                if s <= 0 {
                    break; // sorted: later groups are cheaper still
                }
                for &u in group {
                    taken[u] = true;
                }
                keep(group, s, mix[i]);
                saving += s;
                k += q;
            }
        }
        saving
    };
    let mut best: (i64, usize) = (0, 0);
    for (n, order) in orders.iter().enumerate() {
        let saving = run(order, &mut |_, _, _| {});
        if saving > best.0 {
            best = (saving, n);
        }
    }
    if best.0 > 0 {
        let mut groups: Vec<(Vec<usize>, i64, usize)> = Vec::new();
        run(&orders[best.1], &mut |g, s, k| groups.push((g.to_vec(), s, k)));
        for (group, s, k) in &groups {
            add(&units, group, *s, *k);
        }
    }
    out
}

fn permutations(list: &[usize]) -> Vec<Vec<usize>> {
    if list.len() <= 1 {
        return vec![list.to_vec()];
    }
    let mut all = Vec::new();
    for i in 0..list.len() {
        let mut rest = list.to_vec();
        let x = rest.remove(i);
        for mut p in permutations(&rest) {
            p.insert(0, x);
            all.push(p);
        }
    }
    all
}
