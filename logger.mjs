import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { promisify } from "util";
import { gzip } from "zlib";
import moment from "moment";
//Create logger logging to path LOG_FILE
const LOG_FILE = './log.txt';
const TIMESTAMP = "MM-DD HH:mm:ss (YYYY)";
//Where start() archives the previous log; pruned by server_jobs.mjs
export const LOG_ARCHIVE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "backups", "logs");

//Moves the previous run's log to LOG_ARCHIVE_DIR/log_<start>_<end>.txt.gz. Renamed aside
//first, so anything logged meanwhile lands in the new log.txt rather than being lost
const ASIDE = `${LOG_FILE}.archiving`;
async function archiveLog() {
  const archived = [];
  //A previous start that failed partway left its log aside - archive that before reusing the name
  if (await fs.access(ASIDE).then(() => true, () => false)) archived.push(await archiveAside());
  try { await fs.rename(LOG_FILE, ASIDE); }
  catch (err) {
    if (err.code === "ENOENT") return archived; //No previous log
    throw err;
  }
  archived.push(await archiveAside());
  return archived;
}

async function archiveAside() {
  const [contents, { mtime, birthtime }] = await Promise.all([fs.readFile(ASIDE), fs.stat(ASIDE)]);
  const first = moment(contents.toString("utf8", 0, 64).split("\n")[0].slice(0, TIMESTAMP.length), TIMESTAMP, true);
  const stamp = (m) => m.format("YYYY-MM-DD_HH-mm-ss"); //Time too, since a day can hold several restarts
  const name = `log_${stamp(first.isValid() ? first : moment(birthtime))}_${stamp(moment(mtime))}.txt.gz`;
  await fs.mkdir(LOG_ARCHIVE_DIR, { recursive: true });
  await fs.writeFile(path.join(LOG_ARCHIVE_DIR, name), await promisify(gzip)(contents));
  await fs.rm(ASIDE);
  return name;
}

const logger = {
  log_file: LOG_FILE,
  async log(msg) {
    let date = new Date();
    let curr_dt = moment(date).format(TIMESTAMP);
    let log_str = `${curr_dt} - ${msg}\n`;
    await fs.appendFile(this.log_file, log_str);
  },
  async start() {
    //Fresh log on startup, the old one archived. If archiving fails the old log is kept
    //(as log.txt or log.txt.archiving) for the next start to retry, rather than deleted
    let archived, failure;
    try { archived = await archiveLog(); }
    catch (err) { failure = err; }
    await this.log("Logger started");
    for (const name of archived ?? []) this.log(`Previous log archived to ${path.join(LOG_ARCHIVE_DIR, name)}`);
    if (failure) this.log(`Archiving previous log failed: ${failure.message}`);
  }
}
//Start/restart logger when first required
//await logger.start(); - logger.start() should be called mannually now by the file that needs to start it (only server.mjs!)
//Export logger
export default logger;