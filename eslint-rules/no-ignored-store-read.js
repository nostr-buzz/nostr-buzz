/**
 * The React Compiler remembers what a component computed until a value it knows about changes.
 * A store read or a "just draw again" counter whose value is thrown away is not such a value:
 * whatever the component reads next to it (localStorage, a module variable) stays at its first
 * answer in the built app, while it works in the dev server, where the compiler is off.
 */

/** Whether a function around this node opted out of the compiler. */
function optedOut(node) {
  for (let at = node; at; at = at.parent) {
    const body = at.body?.type === 'BlockStatement' ? at.body.body : undefined;
    if (body?.some((statement) => statement.type === 'ExpressionStatement' && statement.directive === 'use no memo')) return true;
  }
  return false;
}

const nameOf = (callee) => (callee.type === 'MemberExpression' ? callee.property.name : callee.name);

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow store reads and redraw counters whose value is thrown away' },
    schema: [],
    messages: {
      store: 'Use the value useSyncExternalStore returns. Anything read beside it stays at its first answer once the React Compiler has run.',
      redraw: "A redraw counter doesn't refresh what the React Compiler remembers. Read the value with useSyncExternalStore, or start the component with 'use no memo'.",
    },
  },

  create(context) {
    return {
      ExpressionStatement(node) {
        const call = node.expression.type === 'UnaryExpression' ? node.expression.argument : node.expression;
        if (call.type === 'CallExpression' && nameOf(call.callee) === 'useSyncExternalStore' && !optedOut(node)) {
          context.report({ node, messageId: 'store' });
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== 'ArrayPattern' || node.id.elements[0] !== null || node.id.elements.length < 2) return;
        if (node.init?.type !== 'CallExpression' || !['useState', 'useReducer'].includes(nameOf(node.init.callee))) return;
        if (!optedOut(node)) context.report({ node, messageId: 'redraw' });
      },
    };
  },
};
