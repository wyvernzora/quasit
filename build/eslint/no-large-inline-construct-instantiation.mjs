export default {
  meta: { type: 'suggestion', schema: [] },
  create(context) {
    return {
      NewExpression(node) {
        if (node.loc.end.line - node.loc.start.line + 1 > 30) {
          context.report({
            node,
            message: 'Extract constructor arguments so the new expression fits in 30 lines.',
          });
        }
      },
    };
  },
};
