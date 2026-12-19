import noDeepInlineProps from './no-deep-inline-props.mjs';
import noLargeInlineConstructInstantiation from './no-large-inline-construct-instantiation.mjs';
import noSingleUseConstantsModule from './no-single-use-constants-module.mjs';

export default {
  rules: {
    'no-deep-inline-props': noDeepInlineProps,
    'no-large-inline-construct-instantiation': noLargeInlineConstructInstantiation,
    'no-single-use-constants-module': noSingleUseConstantsModule,
  },
};
