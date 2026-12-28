// nodebb-plugin-newsletter
// Require modules from NodeBB

/* global nodebb */

// NodeBB 4.13+ provides nodebb.require; require.main.require is deprecated there.
const nbbRequire = typeof nodebb !== 'undefined' && nodebb.require
  ? nodebb.require
  : require.main.require

exports.SocketAdmin = nbbRequire('./src/socket.io/admin')
exports.SocketPlugins = nbbRequire('./src/socket.io/plugins')

exports.api = nbbRequire('./src/api')
exports.batch = nbbRequire('./src/batch')
exports.controllerHelpers = nbbRequire('./src/controllers/helpers')
exports.db = nbbRequire('./src/database')
exports.Emailer = nbbRequire('./src/emailer')
exports.Groups = nbbRequire('./src/groups')
exports.Meta = nbbRequire('./src/meta')
exports.Pagination = nbbRequire('./src/pagination')
exports.Plugins = nbbRequire('./src/plugins')
exports.Posts = nbbRequire('./src/posts')
exports.Privileges = nbbRequire('./src/privileges')
exports.routeHelpers = nbbRequire('./src/routes/helpers')
exports.Topics = nbbRequire('./src/topics')
exports.translator = nbbRequire('./src/translator')
exports.User = nbbRequire('./src/user')

exports.nconf = nbbRequire('nconf')
exports.winston = nbbRequire('winston')
exports.jwt = nbbRequire('jsonwebtoken')
exports.validator = nbbRequire('validator')
