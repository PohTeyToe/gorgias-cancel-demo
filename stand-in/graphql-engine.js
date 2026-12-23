// Runs the step's real request text through graphql-js, using the types saved from Shopify's published schema.
import { readFileSync } from 'node:fs'
import { buildSchema, getDirectiveValues, graphql } from 'graphql'

const schema = buildSchema(readFileSync(new URL('../schema/shopify-2026-10.graphql', import.meta.url), 'utf8'))

export const graphqlEngine = ({ query, variables, root }) => graphql({
  schema, source: query, variableValues: variables,
  rootValue: {
    ...root,
    refundCreate: ({ input }, _context, info) =>
      root.refundCreate({ input, key: getDirectiveValues(schema.getDirective('idempotent'), info.fieldNodes[0], info.variableValues)?.key }),
  },
})
