var fs = require('fs')
  , path = require('path')
  , zlib = require('zlib')
  , pipeline = require('util').promisify(require('stream').pipeline);

// Create the file with no broader permissions than the original. Restore
// any bits masked by umask only on the descriptor we exclusively created.
function openLog(file, flags, mode, cb) {
  fs.open(file, flags, mode, function(err, fd) {
    if (err) return cb(err);
    if (process.platform === 'win32') return cb(null, fd);
    fs.fchmod(fd, mode, function(err) {
      if (err) return fs.close(fd, function() { cb(err); });
      cb(null, fd);
    });
  });
}

function createWriter(file, mode) {
  return fs.createWriteStream(file, {
    flags: 'ax+',
    mode: mode,
    fs: { open: openLog, write: fs.write, writev: fs.writev, close: fs.close }
  });
}

async function rotate(file, options, mode) {
  var dir = path.dirname(file)
    , prefix = path.basename(file) + '.'
    , names = await fs.promises.readdir(dir)
    , archives = [];

  names.forEach(function(name) {
    if (name.indexOf(prefix) !== 0) return;
    var match = /^(0|[1-9]\d*)(\.gz)?$/.exec(name.slice(prefix.length));
    if (!match || !Number.isSafeInteger(+match[1] + 1)) return;
    archives.push({ name: name, index: +match[1], ext: match[2] || '' });
  });

  // Move older archives first so each destination is free before renaming.
  archives.sort(function(a, b) { return b.index - a.index; });
  for (var i = 0; i < archives.length; i++) {
    var archive = archives[i]
      , source = path.join(dir, archive.name);
    if (archives.length - i >= options.count - 1) {
      await fs.promises.unlink(source);
    } else {
      await fs.promises.rename(source, file + '.' + (archive.index + 1) + archive.ext);
    }
  }

  var rotated = file + '.0';
  await fs.promises.rename(file, rotated);
  if (options.compress !== true) return rotated;

  await pipeline(fs.createReadStream(rotated), zlib.createGzip(), createWriter(rotated + '.gz', mode));
  await fs.promises.unlink(rotated);
  return rotated + '.gz';
}

exports.rotate = rotate;
exports.createWriter = createWriter;
