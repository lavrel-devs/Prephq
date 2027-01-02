const mongoose = require('mongoose'); // Load Mongoose, the MongoDB object modelling library

// Mongo drops requests into a queue ("buffering") while there's no
// active connection, and each queued operation times out on its own
// after bufferTimeoutMS (default 10s) — that's the exact "Operation
// `x.find()` buffering timed out after 10000ms" error. That default
// silently retries forever with no visibility into *why* the initial
// connection never established. This adds explicit timeouts (fail
// fast and loud instead of hanging) and a real retry-with-backoff loop
// so a transient network hiccup on boot doesn't require a manual
// restart, while a persistent failure logs clearly instead of just
// piling up buffering-timeout errors on every request.
const RETRY_DELAYS_MS = [2000, 5000, 10000, 20000, 30000]; // caps at 30s between attempts // Wait times in milliseconds between retries (2s up to 30s)

async function connectDB() { // Connect to MongoDB, retrying until it succeeds
  let attempt = 0; // Count of failed attempts so far
  while (true) { // Loop until the break below runs
    try { // Try one connection
      await mongoose.connect(process.env.MONGODB_URI, { // Connect using the URI from the environment
        serverSelectionTimeoutMS: 8000, // fail fast if the cluster is unreachable, rather than hanging // Give up finding a server after 8 seconds
        socketTimeoutMS: 45000, // Close a socket after 45 seconds of inactivity
      }); // End of connection options
      console.log('✅ MongoDB connected'); // Log success
      break; // Connected, so leave the retry loop
    } catch (err) { // The attempt failed
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]; // Pick the next delay, staying on the last value once the list runs out
      console.error(`❌ MongoDB connection failed (attempt ${attempt + 1}): ${err.message}`); // Log the attempt number and the reason
      console.error(`   Retrying in ${delay / 1000}s... (check MONGODB_URI, Atlas IP whitelist, and network/DNS)`); // Log when the next try happens and what to check
      await new Promise(r => setTimeout(r, delay)); // Pause for the chosen delay
      attempt++; // Move on to the next attempt
    } // End of catch
  } // End of retry loop
} // End of connectDB

mongoose.connection.on('disconnected', () => { // Run when the connection drops
  console.warn('⚠️  MongoDB disconnected — mongoose will attempt to reconnect automatically'); // Warn that Mongoose will try to reconnect
}); // End of disconnected handler
mongoose.connection.on('reconnected', () => { // Run when the connection comes back
  console.log('✅ MongoDB reconnected'); // Log the recovery
}); // End of reconnected handler
mongoose.connection.on('error', (err) => { // Run on connection errors after setup
  console.error('❌ MongoDB connection error:', err.message); // Log the error message
}); // End of error handler

module.exports = { connectDB }; // Export connectDB for other files
