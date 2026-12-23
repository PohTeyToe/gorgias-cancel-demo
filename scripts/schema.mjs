// Fetches Shopify's published Admin schema (no sign-in), checks every operation the step sends,
// and saves only the parts those operations use.
import { writeFileSync } from 'node:fs'
import {
  TypeInfo, buildClientSchema, buildSchema, getIntrospectionQuery, getNamedType, isEnumType, isInputObjectType,
  isInterfaceType, isObjectType, isRequiredArgument, isScalarType, isSpecifiedScalarType, parse, validate, visit, visitWithTypeInfo,
} from 'graphql'
import { OPERATIONS } from '../step/operations.js'

const VERSION = '2026-10'
const URL_ = `https://shopify.dev/admin-graphql-direct-proxy/${VERSION}`
const res = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: getIntrospectionQuery({ inputValueDeprecation: true }) }) })
if (!res.ok) throw new Error(`Schema request failed: ${res.status}`)
const live = buildClientSchema((await res.json()).data)

let failed = false
for (const [name, text] of Object.entries(OPERATIONS)) {
  const errors = validate(live, parse(text))
  console.log(errors.length ? 'FAIL' : 'ok  ', name, errors.map((e) => e.message).join(' | '))
  failed ||= errors.length > 0
}
if (failed) process.exit(1)

// Input fields the step fills in, plus the one it relies on staying at Shopify's default.
const inputs = { RefundInput: ['orderId', 'note', 'transactions', 'allowOverRefunding'], OrderTransactionInput: null, OrderCancelRefundMethodInput: ['originalPaymentMethodsRefund'] }
const used = new Map()
const add = (type, field) => { if (!used.has(type.name)) used.set(type.name, new Set()); if (field) used.get(type.name).add(field) }
const addInput = (type) => {
  type = getNamedType(type)
  if (isInputObjectType(type)) for (const f of Object.values(type.getFields())) {
    if (inputs[type.name] && !inputs[type.name].includes(f.name)) continue
    add(type, f.name); addInput(f.type)
  } else if (!isSpecifiedScalarType(type)) add(type)
}
const usedArgs = new Map()
for (const text of Object.values(OPERATIONS)) {
  const info = new TypeInfo(live)
  visit(parse(text), visitWithTypeInfo(info, { Field(node) {
    const def = info.getFieldDef(), parent = info.getParentType()
    add(parent, def.name)
    const out = getNamedType(def.type)
    if (!isSpecifiedScalarType(out)) add(out)
    const key = `${parent.name}.${def.name}`
    const names = new Set([...(usedArgs.get(key) ?? []), ...node.arguments.map((a) => a.name.value), ...def.args.filter(isRequiredArgument).map((a) => a.name)])
    usedArgs.set(key, names)
    def.args.filter((a) => names.has(a.name)).forEach((a) => addInput(a.type))
  } }))
}
const roots = { [live.getQueryType().name]: 'query', [live.getMutationType().name]: 'mutation' }
const sdl = [...used].map(([name, fields]) => {
  const t = live.getType(name)
  if (isScalarType(t)) return `scalar ${name}`
  if (isEnumType(t)) return `enum ${name} {\n${t.getValues().map((v) => '  ' + v.name).join('\n')}\n}`
  const kind = isInputObjectType(t) ? 'input' : isInterfaceType(t) ? 'interface' : 'type'
  const all = t.getFields()
  const names = isInterfaceType(t) ? Object.keys(all) : [...fields]
  const faces = isObjectType(t) ? t.getInterfaces().filter((i) => used.has(i.name)).map((i) => i.name) : []
  if (faces.includes('Node') && !names.includes('id')) names.push('id')
  const lines = names.map((n) => {
    const f = all[n], keep = usedArgs.get(`${name}.${n}`)
    const args = (f.args ?? []).filter((a) => keep?.has(a.name)).map((a) => `${a.name}: ${a.type}`)
    return `  ${n}${args.length ? `(${args.join(', ')})` : ''}: ${f.type}${f.defaultValue !== undefined && f.defaultValue !== null ? ` = ${JSON.stringify(f.defaultValue)}` : ''}`
  })
  return `${kind} ${name}${faces.length ? ` implements ${faces.join(' & ')}` : ''} {\n${lines.join('\n')}\n}`
})
const text = `# The parts of Shopify's Admin GraphQL schema this step uses, copied from the published schema.
# Source: ${URL_}
# Fetched: ${new Date().toISOString().slice(0, 10)}. Rebuild with: npm run schema

schema {
${Object.entries(roots).map(([n, k]) => `  ${k}: ${n}`).join('\n')}
}

directive @idempotent(key: String!) on FIELD

${sdl.join('\n\n')}
`
const small = buildSchema(text)
for (const [name, op] of Object.entries(OPERATIONS)) { const e = validate(small, parse(op)); if (e.length) throw new Error(`${name}: ${e[0].message}`) }
writeFileSync(new URL('../schema/shopify-2026-10.graphql', import.meta.url), text)
console.log('Saved schema/shopify-2026-10.graphql. OrderCancelUserErrorCode:', live.getType('OrderCancelUserErrorCode').getValues().map((v) => v.name).join(', '))
