# Pinned JP 7.1.1 fixture metadata inputs

These build-time records are retained separately from the browser runtime manifest. support-data.json has one row per master fixture ID; support-receipts.json holds the source manifest fingerprints and exact serialized-object hashes for each authenticated fixture package. Their source commit, asset release, MonoScript digest, input digests and per-ID counts are validated by build_fixture_spatial_metadata.py.

The original master source index is pinned to Sekai-World/sekai-master-db-diff commit 100ea878981049c0666a165abd4400df36c5d664. The 7.1.0.110 canonical asset tree is revision a0581667198e822bcac4746ae83378e6b2edaf4c012a036fa9081fe49d3acb6d. All source receipts are retained so the runtime projection can be checked without bundling per-fixture hashes into the app.

supportStatus is authenticated only when the native fixture object and MonoScript fingerprint match. no_fixture_metadata means there is no ordinary authored metadata object in the pinned aggregate. It does not infer a zero support mask or height. An authenticated empty mask and numeric zero height remain real source values.
