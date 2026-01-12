import { execaCommand } from 'execa';

export async function runCommand(command, { cwd = process.cwd(), env = process.env, shell = true, stdio = 'inherit' } = {}) {
  return execaCommand(command, { cwd, env, shell, stdio });
}
