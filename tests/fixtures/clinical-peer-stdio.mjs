import { createReadStream, createWriteStream } from 'node:fs';

// The JDBC transport peer is a Node executable standing in for java. Bind
// its pipe descriptors directly even when /dev/fd is unavailable.
Object.defineProperty(process, 'stdin', { value: createReadStream(null, { fd: 0 }) });
Object.defineProperty(process, 'stdout', { value: createWriteStream(null, { fd: 1 }) });
