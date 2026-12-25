import { spawn } from "child_process";
import { createWriteStream, promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import moment from "moment";
import logger, { LOG_ARCHIVE_DIR } from "./logger.mjs";
import { notifyPaymentReminder, notifyUnpaidHandoff, notifyAutoDeletion, notifyListservSignups } from "./email-client/notifications.mjs";
import queries from "./queries.mjs";
const { runTrip, getUnpaidAttendance, getLeaderEmails, LISTSERV_FILE } = queries; //This also threads the model-database-sync through queries for safe db interaction
import models from "./models.mjs";
import { Op } from "sequelize";
import sequelize from "./sequelize.mjs"; //The connection itself - destroyTrip opens a transaction on it
import { tickPaymentWatcher } from "./payments/watcher.mjs";
const { Trip } = models;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEMESTER_DIR = path.join(__dirname, "backups", "past_semesters");
const TEMP_DIR = path.join(__dirname, "backups", "temp"); //Snapshots taken before automatic deletions
const TEMP_RETENTION_DAYS = 30;
const LOG_RETENTION_MONTHS = 6;

// async function destroyTrip(trip) {
//     const signups = await trip.getTripSignUps();
//     let proms = signups.map((signup) => signup.destroy());
//     proms.push(trip.destroy());
//     return Promise.all(proms);
// }

async function destroyTrip(trip) {
    const t = await sequelize.transaction();
    try {
      //Grab signups
      const signups = await trip.getTripSignUps({ transaction: t });
      //Delete signups and trip sequentially - this avoids odd deadlocks
      for (const signup of signups) {
        await signup.destroy({ transaction: t });
      }
      await trip.destroy({ transaction: t });
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  }

async function runTrips() {
    logger.log("[SERVER DAEMON] Runnning all of today's trips");
    //Check if there are any open trips whose planned date is today/has passed and delete them
    const todaysDateonly = new Date().toISOString().slice(0, 10);
    const tripsToDelete = await Trip.findAll({
        where: {
            status: "Open",
            plannedDate: {
                [Op.lte]: todaysDateonly,
            }
        }
    });
    //Run trips that are due to be run
    const tripsToRun = await Trip.findAll({
        where: {
            status: "Pre-Trip",
            plannedDate: {
                [Op.lte]: todaysDateonly,
            }
        }
    });
    if (tripsToRun.length > 0) logger.log(`[SERVER DAEMON] Ran ${tripsToRun.length} trip(s)!`);
    //Sequential, not Promise.all: each destroyTrip opens its own transaction on `trips`,
    //and running them concurrently fails intermittently with MariaDB 1020 "Record has
    //changed since last read". This runs once a day over a handful of trips, so awaiting
    //each in turn costs nothing and is the difference between reliable and roughly 50/50.
    if (tripsToDelete.length > 0) {
        //No snapshot, no deletion: the trips stay Open and are retried tomorrow
        try {
            await temporaryBackup();
            for (const trip of tripsToDelete) {
                //Gathered first: the signups saying who led it go with the trip
                const leaders = await getLeaderEmails(trip);
                const signups = await trip.countTripSignUps({ where: { tripRole: "Participant" } });
                await destroyTrip(trip);
                await notifyAutoDeletion(trip, leaders, signups);
            }
            logger.log(`[SERVER DAEMON] Destroyed ${tripsToDelete.length} trips for being open on or past planned date`);
        } catch (error) {
            logger.log(`[SERVER DAEMON] Destroying trips aborted: ${error.message}`);
        }
    }
    for (const trip of tripsToRun) await runTrip(trip);
}

async function backupDatabase(backupPath) {
    await fs.mkdir(path.dirname(backupPath), { recursive: true });

    await new Promise((resolve, reject) => {
        const dump = spawn("mariadb-dump", [
            "-h127.0.0.1",
            "-uservice",
            `-p${process.env.MARIADB_SERVICE_PASSWORD}`,
            "--single-transaction", //Consistent snapshot without locking out the live site
            "boc",
        ]);

        const writeStream = createWriteStream(backupPath);
        dump.stdout.pipe(writeStream);

        let stderrData = "";
        dump.stderr.on("data", (data) => { stderrData += data; });

        dump.on("error", reject);
        writeStream.on("error", reject);
        dump.on("close", (code) => {
            writeStream.end();
            if (code !== 0) {
                reject(new Error(`mariadb-dump exited with code ${code}: ${stderrData}`));
            } else {
                resolve();
            }
        });
    });

    const { size } = await fs.stat(backupPath);
    if (size === 0) throw new Error(`Backup file ${backupPath} is empty`);

    return backupPath;
}

async function semesterBackup() {
    const now = new Date();
    // Each run backs up the semester that just ended. The June run captures the spring of
    // the current year, but the January run captures the PREVIOUS year's fall - so it must
    // not use the new calendar year it is running in.
    const isFall = now.getMonth() + 1 <= 5;
    const season = isFall ? "fall" : "spring";
    const year = isFall ? now.getFullYear() - 1 : now.getFullYear();
    await loggedBackup("semester", path.join(SEMESTER_DIR, `${season}_${year}.sql`));
}

//Call right before any automatic deletion. One file per day: a second call that day
//overwrites the first, which only matters once something deletes more than once a day
export async function temporaryBackup() {
    const date = new Date().toISOString().slice(0, 10);
    return loggedBackup("temporary", path.join(TEMP_DIR, `temp_boc_${date}.sql`));
}

async function loggedBackup(kind, backupPath) {
    logger.log(`[SERVER DAEMON] Creating ${kind} database backup`);
    try {
        await backupDatabase(backupPath);
    } catch (error) {
        logger.log(`[SERVER DAEMON] Database backup failed: ${error.message}`);
        throw error;
    }
    logger.log(`[SERVER DAEMON] Backup successfully written to ${backupPath}`);
    return backupPath;
}

export function pruneTemporaryBackups() {
    return pruneOlderThan(TEMP_DIR, /^temp_boc_.*\.sql$/, moment().subtract(TEMP_RETENTION_DAYS, "days"), "temporary backup");
}

//Same schedule as semesterBackup, so a log can outlive LOG_RETENTION_MONTHS by up to five months
export function pruneLogBackups() {
    return pruneOlderThan(LOG_ARCHIVE_DIR, /^log_.*\.txt\.gz$/, moment().subtract(LOG_RETENTION_MONTHS, "months"), "log backup");
}

//Deletes files in dir matching pattern last modified before cutoff; anything else put there by hand survives
async function pruneOlderThan(dir, pattern, cutoff, kind) {
    let files;
    try {
        files = await fs.readdir(dir);
    } catch (error) {
        if (error.code === "ENOENT") return; //Nothing has been backed up yet
        throw error;
    }
    let pruned = 0;
    for (const file of files.filter((f) => pattern.test(f))) {
        const filePath = path.join(dir, file);
        if ((await fs.stat(filePath)).mtimeMs < cutoff.valueOf()) {
            await fs.unlink(filePath);
            pruned++;
        }
    }
    if (pruned > 0) logger.log(`[SERVER DAEMON] Pruned ${pruned} ${kind}(s) from before ${cutoff.format("YYYY-MM-DD")}`);
}

//Attended-but-unpaid participants hear from us every day for a week after the trip, then
//once more as their names go to the leaders, then never again. Stateless: which email a
//trip gets is a function of today and the trip's date, so a day the server misses is
//simply skipped. `today` is a parameter so test-helpers/remind-payments.mjs can replay days.
const REMINDER_DAYS = 7;
export async function remindPayments(today = new Date()) {
    const daysAgo = (n) => moment(today).subtract(n, "days").format("YYYY-MM-DD");
    const trips = await getUnpaidAttendance(daysAgo(REMINDER_DAYS), daysAgo(1));
    for (const { trip, unpaid } of trips) {
        const final = moment(daysAgo(0)).diff(trip.plannedEndDate ?? trip.plannedDate, "days") >= REMINDER_DAYS;
        await notifyPaymentReminder(trip, unpaid.map((p) => p.email), { final });
        if (final) await notifyUnpaidHandoff(trip, unpaid);
    }
    if (trips.length > 0) logger.log(`[SERVER DAEMON] Sent payment reminders for ${trips.length} trip(s)`);
}

//Weekly, the club inbox gets the listserv signups since the last report, and the file starts
//over. Renamed aside before reading, so a signup arriving mid-report lands in a fresh file;
//the week's copy stays as <file>.sent until next time, in case a send ever went astray.
export async function reportListservSignups() {
    const sent = `${LISTSERV_FILE}.sent`;
    try {
        await fs.rename(LISTSERV_FILE, sent);
    } catch (error) {
        if (error.code === "ENOENT") return; //Nobody signed up this week
        throw error;
    }
    const signups = (await fs.readFile(sent, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    if (signups.length === 0) return;
    await notifyListservSignups(signups);
    logger.log(`[SERVER DAEMON] Reported ${signups.length} listserv signup(s) to the club inbox`);
}

function jobify(cronString, job) {
    return {
        cronString: cronString,
        job: () => job(), //node-cron passes a context object; don't let it land in a job's parameters
        name: job.name, //So test-helpers/remind-payments.mjs can find its job
    }
}

export default [
    jobify("0 5 * * *", runTrips), //Tick status of all trips being run on a given day to Post-Trip at 5am that morning
    jobify("0 0 1 1,6 *", semesterBackup), //Back up database between semesters (ie. Jan 1st and June 1st)
    jobify("0 0 1 1,6 *", pruneLogBackups), //Alongside semesterBackup: delete archived logs older than six months
    jobify("0 3 * * 0", pruneTemporaryBackups), //Weekly, Sundays 3am UTC: delete temporary backups past their retention
    jobify("0 4 * * *", tickPaymentWatcher), //Safety net for the push-based receipt watcher: reconnect if Gmail dropped us, catch anything missed
    jobify("0 14 * * *", remindPayments), //Payment reminders at 10am Providence, when people read mail - not at 1am with the trip jobs
    jobify("0 14 * * 1", reportListservSignups), //Mondays 9am Providence (10am in summer): the week's listserv signups to the club inbox
]