import { findStrikethrooRoot } from './shared/root';
import { computeNextPlanId } from './shared/plan-scan';

const main = (): void => {
  const root = process.argv[2] || findStrikethrooRoot(process.cwd());
  if (!root) {
    process.stderr.write(
      'No .ai/strikethroo root found. Run this from inside an initialized strikethroo workspace.\n'
    );
    process.exit(1);
  }
  process.stdout.write(`${computeNextPlanId(root)}\n`);
  process.exit(0);
};

if (require.main === module) {
  main();
}
