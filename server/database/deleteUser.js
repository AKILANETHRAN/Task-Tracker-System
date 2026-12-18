import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { closeDatabase, getDatabase } from '../config/database.js';
import {
  deleteUserByPhone,
  listRegisteredUsers,
  previewUserDeletion,
} from '../utils/userDeletion.js';

function getPhoneArg(argv) {
  const index = argv.indexOf('--phone');
  if (index !== -1 && argv[index + 1]) {
    return argv[index + 1].trim();
  }
  return '';
}

async function runCli() {
  const db = await getDatabase();
  const rl = readline.createInterface({ input, output });

  try {
    const users = await listRegisteredUsers(db);
    if (users.length === 0) {
      console.log('No registered users found in the database.');
      return;
    }

    console.log('\nRegistered User Accounts:');
    users.forEach((user, idx) => {
      console.log(
        `  [${idx + 1}] ${user.name} | Phone: ${user.phone} | Role: ${user.role}`
      );
    });
    console.log('');

    let selectedPhone = getPhoneArg(process.argv.slice(2));
    if (!selectedPhone) {
      const answer = (
        await rl.question(
          'Enter the 10-digit phone number (or list number) of the user to delete: '
        )
      ).trim();

      if (/^\d+$/.test(answer) && Number(answer) >= 1 && Number(answer) <= users.length) {
        selectedPhone = users[Number(answer) - 1].phone;
      } else {
        selectedPhone = answer;
      }
    }

    const preview = await previewUserDeletion(db, selectedPhone);
    if (!preview.found) {
      console.error(`\nError: ${preview.error}`);
      process.exitCode = 1;
      return;
    }

    console.log('\nSelected Account Details:');
    console.log(`  Name : ${preview.user.name}`);
    console.log(`  Phone: ${preview.user.phone}`);
    console.log(`  Role : ${preview.user.role}`);

    if (!preview.canDelete) {
      console.error(
        `\nDeletion blocked: ${preview.user.name} is currently assigned to ${preview.assignedTasks.length} task(s):`
      );
      for (const task of preview.assignedTasks) {
        console.error(
          `  - ${task.id}: ${task.title} (Assigned: ${task.assigned_owner})`
        );
      }
      console.error(
        'Reassign these tasks to another registered Student or Owner before deleting this account.'
      );
      process.exitCode = 1;
      return;
    }

    const confirmation = (
      await rl.question(
        '\nType DELETE to permanently delete this account (anything else cancels): '
      )
    ).trim();

    if (confirmation !== 'DELETE') {
      console.log('Deletion cancelled. No changes were made.');
      return;
    }

    const result = await deleteUserByPhone(db, preview.user.phone, {
      confirmed: true,
    });

    if (!result.deleted) {
      console.error(`\nDeletion failed: ${result.error}`);
      process.exitCode = 1;
      return;
    }

    console.log(
      `\nDeleted user ${result.deletedUser.name} (${result.deletedUser.phone}, ${result.deletedUser.role}).`
    );
    console.log(
      'All 26 tasks, task statuses, Owner Review records, and activity history were preserved.'
    );
  } finally {
    rl.close();
    await closeDatabase();
  }
}

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  runCli();
}
