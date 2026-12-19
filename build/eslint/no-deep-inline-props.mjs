export default {
  meta: { type: 'suggestion', schema: [] },
  create(context) {
    return {
      ObjectExpression(node) {
        let depth = 1;
        for (let parent = node.parent; parent; parent = parent.parent) {
          if (parent.type === 'ObjectExpression') depth++;
          else if (!['Property', 'SpreadElement', 'ArrayExpression'].includes(parent.type)) break;
        }
        if (depth === 4) {
          context.report({
            node,
            message:
              'Extract this object into a named helper to keep inline objects at most three levels deep.',
          });
        }
      },
    };
  },
};
