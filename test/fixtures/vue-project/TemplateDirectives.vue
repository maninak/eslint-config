<script setup lang="ts">
const items = [1, 2]
</script>

<template>
  <div>
    <!-- eslint-disable-next-line vue/html-self-closing -->
    <p class="used-for-a-warning" />
    <!-- eslint-disable-next-line vue/require-v-for-key -->
    <p v-for="item in items">{{ item }}</p>
    <!-- eslint-disable-next-line vue/no-v-html -->
    <p>unused</p>
    <!-- eslint-disable-next-line vue/no-such-rule -->
    <p>unknown rule</p>
  </div>
</template>
