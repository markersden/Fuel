// Fuel AI: estimates nutrition for food lines and meal photos with Cloudflare Workers AI.
// No key in the app. Only Fuel's own two request types are accepted, so it can't be used as a general chatbot.
//   POST /v1/estimate  {kind:"lines", lines:["1 bowl pho", ...]}
//   POST /v1/estimate  {kind:"meal", note:"...", image:"<base64 jpeg, optional>"}
// Reply: {text:"<JSON from the model>"}; the app parses it exactly like the Gemini reply.

const VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';   // reads photos
const TEXT_MODEL = '@cf/openai/gpt-oss-120b';                       // strongest food knowledge on Workers AI

// strict JSON output, so there is no prose to strip and fewer tokens to pay for
const LINES_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          line: { type: 'integer' }, name: { type: 'string' }, per_unit_grams: { type: 'number' }, units: { type: 'number' },
          unit: { type: 'string' }, kcal: { type: 'number' }, protein_g: { type: 'number' }, carbs_g: { type: 'number' },
          fat_g: { type: 'number' }, fiber_g: { type: 'number' }
        },
        required: ['line', 'name', 'per_unit_grams', 'units', 'unit', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g']
      }
    }
  },
  required: ['items']
};
const MEAL_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, grams: { type: 'number' }, kcal: { type: 'number' }, protein_g: { type: 'number' },
          carbs_g: { type: 'number' }, fat_g: { type: 'number' }, confidence: { type: 'string', enum: ['high', 'medium', 'low'] }
        },
        required: ['name', 'grams', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'confidence']
      }
    },
    note: { type: 'string' }
  },
  required: ['items', 'note']
};

// realistic restaurant and home portions: small models under-estimate these badly without them
const PORTIONS = 'Typical portions: 1 restaurant bowl of noodle soup (pho, ramen) 600-750 g whole bowl; 1 slice of a large pizza 105-120 g; 1 burger 220-280 g; 1 burrito 350-450 g; ' +
  '1 plate of rice and curry 350-450 g; chole bhature = 2 bhature (60-70 g each) + 200 g chole; 1 plate biryani 350 g; 1 dosa 100-120 g with 150 g sambar if mentioned; ' +
  '1 bowl or katori of dal or curry 150-200 g; 1 cup cooked rice 160-190 g; 1 cup = 240 ml; 1 glass = 250 ml; 1 slice of bread 30 g; 1 roti 35-40 g; 1 tbsp oil = 14 g (120 kcal). ' +
  'Restaurant and fried food carries more oil than home food. Double-check: kcal is close to 4*protein + 4*carbs + 9*fat.\n';
const MAX_LINES = 15, MAX_LINE = 140, MAX_NOTE = 600, MAX_IMAGE_B64 = 3_000_000;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400'
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS } });
}

function linesPrompt(lines) {
  return 'You are a registered dietitian filling in a calorie log. For each food line, estimate the portion and its nutrition from USDA FoodData Central, the national food tables of the dish\'s cuisine (IFCT for Indian food), or the brand\'s published label for branded and chain items.\n' +
    PORTIONS +
    lines.map((l, i) => (i + 1) + '. ' + l).join('\n') +
    '\nReturn one item per line: line number, short food name, grams in one unit (per_unit_grams), how many units, the unit (pc, bowl, cup, glass, plate, slice or serving), and kcal, protein_g, carbs_g, fat_g, fiber_g as totals for the whole line. Skip lines that are not food.';
}

function mealPrompt(note, hasImg) {
  return 'You are a careful sports dietitian estimating a meal for a calorie log.\n' +
    (hasImg ? 'Look at the photo. Identify every distinct food and drink. Estimate each portion in grams (or ml for drinks) from visual cues: a dinner plate is about 26 cm across, a small bowl holds about 150 ml, a cup is about 240 ml, a tortilla or roti is about 15-20 cm. Count pieces you can see.\n'
      : 'The person describes what they ate below. Turn it into separate items with realistic gram amounts for the portions named.\n') +
    PORTIONS +
    'Assume typical home or restaurant preparation for the cuisine each food comes from. Use USDA FoodData Central values (or the national food tables of that cuisine, such as IFCT for Indian dishes) for the prepared dish, and include visible oil, butter, sauces and dressings in that dish. Do not invent items you cannot see or that were not mentioned.\n' +
    (note ? 'What the person says about this meal (trust it over the photo): """' + note + '"""\n' : '') +
    'Reply with JSON only, no prose, in exactly this shape:\n{"items":[{"name":"short food name","grams":number,"kcal":number,"protein_g":number,"carbs_g":number,"fat_g":number,"confidence":"high"|"medium"|"low"}],"note":"one short sentence on what would most change this estimate"}\n' +
    'Numbers are totals for the estimated portion. If there is no food, reply {"items":[],"note":"No food found."}';
}

// the text of a Workers AI reply, whichever format the model answers in
function replyText(out) {
  if (!out) return '';
  if (typeof out.response === 'string') return out.response;
  if (out.response && typeof out.response === 'object') return JSON.stringify(out.response);
  if (Array.isArray(out.output)) {
    return out.output.filter(o => o.type === 'message').flatMap(o => o.content || []).map(c => c.text || '').join('');
  }
  if (out.choices && out.choices[0]) return (out.choices[0].message && out.choices[0].message.content) || '';
  return '';
}

function hasItems(text) {
  try { const a = text.indexOf('{'), b = text.lastIndexOf('}'); const j = JSON.parse(text.slice(a, b + 1)); return Array.isArray(j.items) && j.items.length > 0; }
  catch { return false; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method === 'GET' && url.pathname === '/') return json({ ok: true, service: 'fuel-ai' });
    if (request.method !== 'POST' || url.pathname !== '/v1/estimate') return json({ error: 'not found' }, 404);

    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    if (env.LIMIT) {
      const { success } = await env.LIMIT.limit({ key: ip });
      if (!success) return json({ error: 'rate_limited' }, 429);
    }

    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }

    let messages, model = TEXT_MODEL, schema = MEAL_SCHEMA;
    if (body && body.kind === 'lines' && Array.isArray(body.lines)) {
      const lines = body.lines.map(l => String(l || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE)).filter(Boolean).slice(0, MAX_LINES);
      if (!lines.length) return json({ error: 'no lines' }, 400);
      messages = [{ role: 'user', content: linesPrompt(lines) }];
      schema = LINES_SCHEMA;
    } else if (body && body.kind === 'meal') {
      const note = String(body.note || '').slice(0, MAX_NOTE);
      const image = typeof body.image === 'string' ? body.image : '';
      if (image.length > MAX_IMAGE_B64) return json({ error: 'image too large' }, 413);
      if (!note && !image) return json({ error: 'empty' }, 400);
      const text = mealPrompt(note, !!image);
      if (image) model = VISION_MODEL;
      messages = [{
        role: 'user',
        content: image ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image } }] : text
      }];
    } else {
      return json({ error: 'unknown request' }, 400);
    }

    try {
      let text = '';
      for (let attempt = 0; attempt < 2 && !hasItems(text); attempt++) {
        const out = model === TEXT_MODEL
          ? await env.AI.run(model, {
              instructions: 'Reply with a single JSON object only, matching this JSON schema: ' + JSON.stringify(schema),
              input: messages[0].content, reasoning: { effort: 'low' }
            })
          : await env.AI.run(model, { messages, max_tokens: 1200, temperature: 0.1, response_format: { type: 'json_schema', json_schema: schema } });
        text = replyText(out);
      }
      return json({ text });
    } catch (e) {
      const msg = String(e && e.message || e);
      // the free daily allowance is used up: Workers AI refuses until it resets
      if (/limit|quota|capacity|4006|neuron/i.test(msg)) return json({ error: 'daily_limit' }, 429);
      return json({ error: 'ai_error' }, 502);
    }
  }
};
