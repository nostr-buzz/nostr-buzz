import noIgnoredStoreRead from './no-ignored-store-read.js';
import noInlineScript from './no-inline-script.js';
import noPlaceholderComments from './no-placeholder-comments.js';
import requireWebmanifest from './require-webmanifest.js';

export default {
  rules: {
    'no-ignored-store-read': noIgnoredStoreRead,
    'no-inline-script': noInlineScript,
    'no-placeholder-comments': noPlaceholderComments,
    'require-webmanifest': requireWebmanifest,
  },
};
